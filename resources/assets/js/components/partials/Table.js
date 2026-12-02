import React, {Fragment, useEffect, useRef, useState} from 'react'
import {Alert, Button, ButtonGroup, Card, Col, Container, Dropdown, FormControl, InputGroup, Row, Modal} from 'react-bootstrap'
import Select from 'react-select'
import {useHistory, useLocation} from 'react-router-dom'
import queryString from 'query-string'
import {TabulatorFull as Tabulator} from 'tabulator-tables'
import {toast} from 'react-toastify'

import {useAPI} from '../../contexts/APIContext'
import {useUser} from '../../contexts/UserContext'
import {getUserStorageItem, removeUserStorageItem, setUserStorageItem} from '../../utils/userStorage'
import TableFilters from './TableFilters'

/**
 * Lets a click anywhere in a selection column's cell toggle it, not only a click on the checkbox itself.
 * Tabulator's rowSelection checkbox stops its own clicks from bubbling, so these handlers see only clicks beside it
 * and nothing toggles twice. The header does what its checkbox does: deselect all if any are selected, else select all.
 */
const withClickableSelectionCells = columns => columns.map(column => column.formatter !== 'rowSelection' ? column : {
    ...column,
    cssClass: [column.cssClass, 'selection-cell'].filter(Boolean).join(' '),
    cellClick: (event, cell) => cell.getRow().toggleSelect(),
    headerClick: (event, column) => {
        const table = column.getTable()
        if(table.getSelectedRows().length)
            table.deselectRow()
        else
            table.selectRow(column.getDefinition().formatterParams?.rowRange)
    },
})

/**
 * Everything the table remembers is stored per logged in user (see utils/userStorage), under these keys.
 * sortedList is also read by the record pages (Bill, Invoice, ...) for their previous/next buttons.
 */
const storageKeys = tableName => ({
    columnVisibility: `${tableName}.columnVisibility`,
    groupBy: `${tableName}.groupBy`,
    queryString: `${tableName}.queryString`,
    sort: `${tableName}.sort`,
    sortedList: `${tableName}.sortedList`,
})

/**
 * The URL is the single source of truth for which filters are applied. Navigations made by the table itself (apply, clear,
 * load a saved query) carry this history state marker, so an empty query string from them means "no filters" rather than
 * "fresh visit, restore the last used (or default) query"
 */
const tableNavigationState = {fromTableFilters: true}

/**
 * A toolbar menu entry that opens a submenu to its left on hover. It stays open while something inside it has focus,
 * so the Queries name box doesn't close mid-typing when the mouse drifts. Styles: .table-submenu in ffe.scss
 */
const Submenu = ({title, style, children}) =>
    <div className='table-submenu'>
        <h6><i className='fas fa-caret-left'></i> {title}</h6>
        <div className='table-submenu-menu dropdown-menu' style={style}>
            {children}
        </div>
    </div>

const filterKey = filter => `filter[${filter.db_field}]`

// Only the filter params, in a stable (sorted) order, so draft and applied queries can be compared
const normalizeFilterQuery = query => {
    const parsed = queryString.parse(query ?? '')
    const filterParams = {}
    Object.keys(parsed).forEach(key => {
        if(key.startsWith('filter['))
            filterParams[key] = Array.isArray(parsed[key]) ? parsed[key].join(',') : parsed[key]
    })
    return queryString.stringify(filterParams)
}

const filtersFromQuery = (filterDefinitions, query) => {
    const parsed = queryString.parse(query ?? '')
    return filterDefinitions.map(filter => {
        const value = parsed[filterKey(filter)]
        return {
            ...filter,
            active: value !== undefined,
            value: Array.isArray(value) ? value.join(',') : (value ?? ''),
        }
    })
}

// The value a filter starts with when the user adds it, so what the filter shows is what gets applied
const defaultFilterValue = filter => {
    switch(filter.type) {
        case 'BooleanFilter':
            return String(filter.default ?? false)
        case 'NumberBetweenFilter':
            if(filter.defaultLowerBound == undefined && filter.defaultUpperBound == undefined)
                return ''
            return `${filter.defaultLowerBound ?? ''},${filter.defaultUpperBound ?? ''}`
        default:
            return ''
    }
}

export default function Table(props) {
    const api = useAPI()
    const history = useHistory()
    const location = useLocation()
    const tableRef = useRef(null)
    const {authenticatedUser} = useUser()

    const userId = authenticatedUser.user_id
    const keys = storageKeys(props.tableName)
    const defaultGroupBy = props.groupBy || null

    // Group by options can hold functions, so the choice is stored by its label and looked up again on load
    const getStoredGroupBy = () => {
        const label = getUserStorageItem(userId, keys.groupBy)
        if(label === null)
            return defaultGroupBy
        if(defaultGroupBy?.label === label)
            return defaultGroupBy
        return props.groupByOptions.find(option => option.label === label) ?? defaultGroupBy
    }

    // Only restore a stored sort for columns that still exist
    const getStoredSort = () => {
        try {
            const stored = JSON.parse(getUserStorageItem(userId, keys.sort))
            const fields = props.columns.map(column => column.field)
            const sort = Array.isArray(stored) ? stored.filter(sorter => fields.includes(sorter.column)) : []
            return sort.length ? sort : props.initialSort
        } catch(error) {
            return props.initialSort
        }
    }

    const [columns, setColumns] = useState([])
    const [filters, setFilters] = useState([])
    const [groupBy, setGroupBy] = useState(getStoredGroupBy)
    const [isLoading, setIsLoading] = useState(true)
    const [queries, setQueries] = useState([])
    const [queryName, setQueryName] = useState('')
    // Set to the server's row limit when the result was cut off at it (see BillModelFactory::BuildTable), otherwise null
    const [resultLimit, setResultLimit] = useState(null)
    const [table, setTable] = useState(null)
    const [tableData, setTableData] = useState([])
    const [tableBuilt, setTableBuilt] = useState(false)

    // Whenever the applied query (the URL) changes: restore a saved/default query on a fresh visit, otherwise sync the
    // filter inputs to the URL and fetch the matching data
    useEffect(() => {
        if(props.triggerReload)
            props.setTriggerReload(false)

        document.title = `${props.pageTitle} - Fast Forward Express`

        if(!location.search && !location.state?.fromTableFilters) {
            const restoredQuery = getUserStorageItem(userId, keys.queryString) ?? props.defaultFilterQuery ?? ''
            if(normalizeFilterQuery(restoredQuery)) {
                history.replace({search: restoredQuery, state: tableNavigationState})
                return
            }
        }

        setFilters(filtersFromQuery(props.filters, location.search))
        setUserStorageItem(userId, keys.queryString, location.search)

        // Ignore the response if the query changes again before it arrives, so a slow request can't overwrite newer results
        let isCurrentRequest = true
        setIsLoading(true)
        api.get(`${props.baseRoute}${location.search}`).then(response => {
            if(!isCurrentRequest)
                return
            // Read before transformResponse, which may only pass through data and queries
            setResultLimit(response.result_limit?.truncated ? response.result_limit.limit : null)
            if(props.transformResponse)
                response = props.transformResponse(response)
            setTableData(response.data)
            setQueries(response.queries ?? [])
            setIsLoading(false)
        }, () => {
            if(isCurrentRequest)
                setIsLoading(false)
        })

        return () => {isCurrentRequest = false}
    }, [location.search, props.triggerReload])

    // Filter definitions can arrive/change after the URL sync above has run (e.g. a SelectFilter whose selections are
    // loaded asynchronously from a context). Merge the latest definitions in, preserving the active/value state of
    // filters that are already present so we don't clobber the user's unapplied edits.
    useEffect(() => {
        setFilters(current => {
            const fromQuery = filtersFromQuery(props.filters, location.search)
            return fromQuery.map(filter => {
                const existing = current.find(existingFilter => existingFilter.db_field == filter.db_field)
                return existing ? {...filter, active: existing.active, value: existing.value} : filter
            })
        })
    }, [props.filters])

    // Initialize datatable
    useEffect(() => {
        if(tableRef.current && !table && !isLoading) {
            const newTabulator = new Tabulator(tableRef.current, {
                columns: withClickableSelectionCells(columns),
                data: tableData,
                groupBy: groupBy?.value ?? null,
                groupHeader: groupBy?.groupHeader ?? null,
                layout: 'fitColumns',
                pagination: 'local',
                paginationSize: 20,
                printAsHtml: true,
                printStyled: true,
                initialSort: getStoredSort(),
                rowFormatter: props.rowFormatter ?? null,
                selectableRows: props.selectableRows ?? false,
                selectableRowsCheck: () => {return props.selectableRows ? true : false}
            })

            newTabulator.on('tableBuilt', () => setTableBuilt(true))
            newTabulator.on('dataSorted', (sorters, rows) => {
                setUserStorageItem(userId, keys.sort, JSON.stringify(sorters.map(sorter => ({column: sorter.field, dir: sorter.dir}))))
                if(rows && props.indexName)
                    setUserStorageItem(userId, keys.sortedList, rows.map(row => row.getData()[props.indexName]))
            })

            setTable(newTabulator)
        }
    }, [tableRef.current, isLoading])

    // Handle table data changes
    useEffect(() => {
        if(table && !isLoading)
            table.setData(tableData)
    }, [tableData])

    useEffect(() => {
        let localStorageColumnVisibility = getUserStorageItem(userId, keys.columnVisibility)
        let columnsWithVisibilityParsed = null
        if(localStorageColumnVisibility) {
            localStorageColumnVisibility = JSON.parse(localStorageColumnVisibility)
            columnsWithVisibilityParsed = props.columns.map(column => {
                const visible = localStorageColumnVisibility.find(columnVisibility => columnVisibility.field == column.field && columnVisibility.title == column.title)
                if(visible)
                    return {...column, visible: visible.visible}
                return column
            })
        }

        if(columnsWithVisibilityParsed?.length) {
            setColumns(columnsWithVisibilityParsed)
        } else {
            const updatedColumns = props.columns.map(column => {
                const oldColumn = columns.find(oldColumn => oldColumn.field == column.field)
                if(oldColumn)
                    return {...column, visible: oldColumn.visible}
                return column
            })
            setColumns(updatedColumns)
        }

    }, [props.columns])

    // Handle column definition changes
    useEffect(() => {
        if(tableBuilt)
            table.setColumns(withClickableSelectionCells(columns))
    }, [columns])

    // Handle groupBy changes
    useEffect(() => {
        if(groupBy?.value && table) {
            table?.setGroupBy(groupBy.value)
            if(groupBy.groupHeader)
                table?.setGroupHeader(groupBy.groupHeader)
            else
                table?.setGroupHeader()
        } else
            table?.setGroupBy()
    }, [groupBy])

    const deleteQuery = query => {
        if(confirm(`Are you sure you wish to delete query "${query.name}?\nThis action can not be undone`))
            api.delete(`/queries/${query.id}`).then(response => {
                setQueries(response)
            })
    }

    const getQueryFromFilters = () => {
        const activeFilters = {}
        filters.forEach(filter => {
            if(filter.active && filter.value)
                activeFilters[filterKey(filter)] = filter.value
        })
        return queryString.stringify(activeFilters)
    }

    const appliedQuery = normalizeFilterQuery(location.search)
    const hasUnappliedChanges = getQueryFromFilters() !== appliedQuery

    const applyFilters = () => {
        history.push({search: getQueryFromFilters(), state: tableNavigationState})
    }

    // Back to the page's default filters (computed fresh, so date-relative defaults roll forward), not to no filters at all
    const defaultQuery = normalizeFilterQuery(props.defaultFilterQuery)
    const isDefaultApplied = appliedQuery === defaultQuery && !hasUnappliedChanges

    const resetFilters = () => {
        history.push({search: defaultQuery, state: tableNavigationState})
    }

    const selectGroupBy = option => {
        setGroupBy(option)
        setUserStorageItem(userId, keys.groupBy, option.label)
    }

    // Back to the page's default columns, grouping and sort. Filters are left alone (that's what Reset is for)
    const resetView = () => {
        removeUserStorageItem(userId, keys.columnVisibility)
        removeUserStorageItem(userId, keys.groupBy)
        removeUserStorageItem(userId, keys.sort)
        setColumns(props.columns)
        setGroupBy(defaultGroupBy)
        table?.setSort(props.initialSort ?? [])
    }

    // Show or hide every group (and nested subgroup), redrawing once at the end rather than once per group
    const setAllGroupsOpen = open => {
        if(!table)
            return
        const toggleGroups = groups => groups.forEach(group => {
            open ? group.show() : group.hide()
            toggleGroups(group.getSubGroups())
        })
        table.blockRedraw()
        toggleGroups(table.getGroups())
        table.restoreRedraw()
    }

    const handleActiveFiltersChange = activeFilters => {
        setFilters(current => current.map(filter => {
            const isActive = (activeFilters ?? []).some(activeFilter => activeFilter.db_field == filter.db_field)
            if(isActive && !filter.active)
                return {...filter, active: true, value: filter.value || defaultFilterValue(filter)}
            if(!isActive && filter.active)
                return {...filter, active: false}
            return filter
        }))
    }

    const saveCurrentQuery = () => {
        if(!queryName) {
            toast.warn('Please enter a name for the query!')
            return
        }
        const data = {
            name: queryName,
            query_string: location.search,
            table: props.tableName.toLowerCase()
        }
        api.post('/queries', data).then(response => {
            setQueries(response)
            setQueryName('')
        })
    }

    /**
     * Note: We check both field and title here, because for navigation reasons, several columns may use the same "field" in the backend, and then
     * display different data due to the formatter. Checking both ensures that we only enable/disable one field instead of multiple
     */
    const toggleColumnVisibility = (toggleColumn) => {
        const newColumns = columns.map(column => {
            if(column.field == toggleColumn.field && column.title == toggleColumn.title) {
                if(column.visible === undefined)
                    return {...column, visible: false}
                else
                    return {...column, visible: !column.visible}
            }
            return column
        })
        const columnVisibility = newColumns.filter(column => !!column.field).map(column => {
            return {field: column.field, title: column.title, visible: column.visible != false}
        })
        setUserStorageItem(userId, keys.columnVisibility, JSON.stringify(columnVisibility))
        setColumns(newColumns)
    }

    const writeQueryToClipboard = async (queryString) => {
        try {
            await navigator.clipboard.writeText(location.pathname + queryString)
            toast.success('Query copied to clipboard!')
        } catch (error) {
            console.error('Unable to write to clipboard', error.message)
        }
    }

    return (
        <Row>
            <Col md={12}>
                <Modal show={isLoading}>
                    <h4>Requesting data, please wait... <i className='fas fa-spinner fa-spin'></i></h4>
                </Modal>
                <Card>
                    <Card.Header>
                        <Container fluid>
                            <Row>
                                <Col>
                                    <Card.Title>{props.pageTitle}</Card.Title>
                                    <h6>{tableData.length} results</h6>
                                </Col>
                                {props.createObjectFunction &&
                                    <Col md={2}>
                                        <Button variant='success' onClick={props.createObjectFunction}>
                                            <i className='fas fa-square-plus'></i>Create {props.pageTitle}
                                        </Button>
                                    </Col>
                                }
                                <Col md={props.createObjectFunction ? 6 : 8}>
                                    <InputGroup style={{display: 'flex', width: '100%'}}>
                                        <InputGroup.Text>Select Active Filters: </InputGroup.Text>
                                        <Select
                                            options={filters.filter(filter => filter.type != 'SelectFilter' || filter.creatable || (filter.selections && filter.selections.length > 1))}
                                            value={filters.filter(filter => filter.active) || ''}
                                            getOptionLabel={option => option.name}
                                            onChange={filters => handleActiveFiltersChange(filters)}
                                            isDisabled={filters.length === 0}
                                            isMulti
                                            styles={{
                                                container: (baseStyles, state) => ({
                                                    ...baseStyles,
                                                    flexGrow: 1,
                                                }),
                                                menuList: (baseStyles, state) => ({
                                                    ...baseStyles,
                                                    fontSize: 14,
                                                })
                                            }}
                                        />
                                        <Button
                                            variant={hasUnappliedChanges ? 'warning' : 'success'}
                                            onClick={applyFilters}
                                            title={hasUnappliedChanges ? 'The filters shown have changed and have not been applied yet' : ''}
                                        >Apply Filters{hasUnappliedChanges ? ' *' : ''}</Button>
                                        <Button
                                            variant='secondary'
                                            onClick={resetFilters}
                                            disabled={isDefaultApplied}
                                            title="Reset the filters to this page's default"
                                        >Reset</Button>
                                    </InputGroup>
                                </Col>
                                <Col style={{textAlign: 'right'}}>
                                    <ButtonGroup>
                                        {/* autoClose='outside': both menus stay open while items are clicked (e.g. toggling several columns), as before */}
                                        <Dropdown as={ButtonGroup} autoClose='outside' align='end'>
                                            <Dropdown.Toggle variant='secondary'>View</Dropdown.Toggle>
                                            <Dropdown.Menu>
                                                <Submenu title='Columns'>
                                                    {columns.filter(column => {
                                                        return column.field != undefined
                                                        }).sort((a, b) => {
                                                            if(a.title > b.title)
                                                                return 1
                                                            else if(b.title > a.title)
                                                                return -1
                                                            return 0
                                                        }).map(column =>
                                                            <Dropdown.Item
                                                                key={`${column.field}.${column.title}`}
                                                                style={{color: column.visible === false  ? 'red' : 'black'}}
                                                                onClick={() => toggleColumnVisibility(column)}
                                                            >{column.title}</Dropdown.Item>
                                                    )}
                                                </Submenu>
                                                {props.groupByOptions.length > 0 &&
                                                    <Submenu title='Group By'>
                                                        {props.groupByOptions.map(option =>
                                                            <Dropdown.Item
                                                                key={option.label}
                                                                style={{
                                                                    background: option.value == groupBy?.value ? 'green' : 'none',
                                                                    color: option.value == groupBy?.value ? 'white' : 'black'
                                                                }}
                                                                onClick={() => selectGroupBy(option)}
                                                            >{option.label}</Dropdown.Item>
                                                        )}
                                                    </Submenu>
                                                }
                                                <Dropdown.Item onClick={resetView}>
                                                    <h6><i className='fas fa-undo' style={{paddingRight: '5px'}}></i>Reset View</h6>
                                                </Dropdown.Item>
                                            </Dropdown.Menu>
                                        </Dropdown>
                                        <Dropdown as={ButtonGroup} autoClose='outside' align='end'>
                                            <Dropdown.Toggle variant='secondary'>Actions</Dropdown.Toggle>
                                            <Dropdown.Menu>
                                                <Dropdown.Item
                                                    onClick={table?.print}
                                                ><h6><i className='fas fa-print' style={{paddingRight: '5px'}}></i>Print Table</h6>
                                                </Dropdown.Item>
                                                {groupBy?.value &&
                                                    <Fragment>
                                                        <Dropdown.Item onClick={() => setAllGroupsOpen(true)}>
                                                            <h6><i className='fas fa-expand-alt' style={{paddingRight: '5px'}}></i>Expand All Groups</h6>
                                                        </Dropdown.Item>
                                                        <Dropdown.Item onClick={() => setAllGroupsOpen(false)}>
                                                            <h6><i className='fas fa-compress-alt' style={{paddingRight: '5px'}}></i>Collapse All Groups</h6>
                                                        </Dropdown.Item>
                                                    </Fragment>
                                                }
                                                {props.withSelected &&
                                                    <Submenu title='With Selected'>
                                                        <ButtonGroup vertical style={{padding: 10, margin: 0}}>
                                                            {props.withSelected.map(menuItem =>
                                                                <Button
                                                                    key={menuItem.label}
                                                                    onClick={() => menuItem.onClick(table?.getSelectedRows(), menuItem.options ?? null)}
                                                                    disabled={!tableBuilt}
                                                                    size='sm'
                                                                >
                                                                    <h6>{menuItem.icon && <i className={menuItem.icon}></i>} {menuItem.label}</h6>
                                                                </Button>
                                                            )}
                                                        </ButtonGroup>
                                                    </Submenu>
                                                }
                                                <Submenu title='Queries' style={{width: '400px'}}>
                                                    <InputGroup>
                                                        <InputGroup.Text>Name: </InputGroup.Text>
                                                        <FormControl
                                                            value={queryName}
                                                            onChange={event => setQueryName(event.target.value)}
                                                        ></FormControl>
                                                        <Button
                                                            onClick={saveCurrentQuery}
                                                        >Save As</Button>
                                                    </InputGroup>
                                                    {queries &&
                                                        <Fragment>
                                                            <hr />
                                                            <ButtonGroup vertical style={{width: '100%'}}>
                                                                {queries.map(query =>
                                                                    <ButtonGroup key={query.id + '.buttonGroup'}>
                                                                        <Button
                                                                            key={query.id + '.delete'}
                                                                            onClick={() => deleteQuery(query)}
                                                                            size='sm'
                                                                            variant='danger'
                                                                            style={{flex: 0}}
                                                                        ><i className='fas fa-trash'></i></Button>
                                                                        <Button
                                                                            key={query.id + '.load'}
                                                                            onClick={() => history.push({search: query.query_string, state: tableNavigationState})}
                                                                            size='sm'
                                                                            style={{flex: 1}}
                                                                        >{query.name}</Button>
                                                                        <Button
                                                                            key={query.id + '.share'}
                                                                            onClick={() => writeQueryToClipboard(query.query_string)}
                                                                            size='sm'
                                                                            style={{flex: 0}}
                                                                            variant='success'
                                                                        ><i className='fas fa-clipboard'></i></Button>
                                                                    </ButtonGroup>
                                                                )}
                                                            </ButtonGroup>
                                                        </Fragment>
                                                    }
                                                </Submenu>
                                            </Dropdown.Menu>
                                        </Dropdown>
                                    </ButtonGroup>
                                </Col>
                            </Row>
                        </Container>
                    </Card.Header>
                    {filters.some(filter => filter.active) &&
                        <Card.Body>
                            <Row>
                                <Col md={12}>
                                    <TableFilters
                                        filters={filters}
                                        setFilters={setFilters}
                                    />
                                </Col>
                            </Row>
                        </Card.Body>
                    }
                    {resultLimit &&
                        <Alert variant='warning' className='mb-0 rounded-0'>
                            <i className='fas fa-exclamation-triangle'></i> Showing the {resultLimit.toLocaleString()} most recent results only - older results matching these filters are hidden. Narrow your filters (for example, by date) to see them.
                        </Alert>
                    }
                    <Card.Footer>
                        <div ref={tableRef} style={{ fontSize: '0.85rem' }}></div>
                    </Card.Footer>
                </Card>
            </Col>
        </Row>
    )
}

