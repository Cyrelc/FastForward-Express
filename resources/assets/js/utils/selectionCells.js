/**
 * Material React Table props that let a click anywhere in the row-selection column's cells toggle them, not only a
 * click on the checkbox itself. Spread into useMaterialReactTable({...}).
 *
 * MRT's checkboxes stop their own clicks from bubbling, so these handlers see only clicks beside them and nothing
 * toggles twice. Rows that can't be selected (enableRowSelection) are left alone. The header does what its checkbox
 * does with pagination off: select every selectable row, or clear them all if they already are.
 *
 * Tabulator tables get the same from partials/Table.js.
 */
const SELECT_COLUMN = 'mrt-row-select'

export const mrtSelectionCellProps = {
    muiTableBodyCellProps: ({cell, row}) => cell.column.id === SELECT_COLUMN && row.getCanSelect()
        ? {onClick: () => row.toggleSelected(), sx: {cursor: 'pointer'}}
        : {},
    muiTableHeadCellProps: ({column, table}) => column.id === SELECT_COLUMN
        ? {onClick: () => table.toggleAllPageRowsSelected(!table.getIsAllPageRowsSelected()), sx: {cursor: 'pointer'}}
        : {},
}
