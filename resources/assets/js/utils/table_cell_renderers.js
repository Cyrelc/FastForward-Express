import React from 'react';

import {useNavigate} from 'react-router'

/**
 * 
 * @param {string} renderedCellValue the cell value as given by the material-table
 * @param {row} row the row object, as given by the material-table
 * @param {labelField} string a field name if you wish to label with a different value than the cell content
 * @param {redirectField} string a field name if you wish to redirect to a different value than the cell content
 * @param {url} string string representation of a string if you want to statically set the redirect
 */
export const LinkCellRenderer = ({renderedCellValue, row, urlPrefix, labelField = null, redirectField = null, url = null}) => {
    const navigate = useNavigate()

    const handleClick = () => {
        if(url)
            navigate(url)
        else if(redirectField)
            navigate(`${urlPrefix}${row.original[redirectField]}`)
        else
            navigate(`${urlPrefix}${renderedCellValue}`)
    }

    return (
        <span
            style={{ cursor: 'pointer', color: 'inherit', textDecoration: 'underline' }}
            onClick={handleClick}
        >
            {labelField ? row.original[labelField] : renderedCellValue}
        </span>
    );
};

export const CurrencyCellRenderer = ({cell}) => (
    <div>
        {new Intl.NumberFormat('en-US', {
        style: 'currency',
        currency: 'USD'
        }).format(cell.getValue())}
    </div>
)

