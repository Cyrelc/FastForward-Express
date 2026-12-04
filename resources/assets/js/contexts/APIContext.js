import React, { createContext, useContext } from 'react'
import APIService from '../services/APIService'
import {useNavigate} from 'react-router'

const APIContext = createContext()

export const APIProvider = ({children}) => {
    const navigate = useNavigate()
    const apiService = new APIService(navigate)

    return (
        <APIContext.Provider value={apiService}>
            {children}
        </APIContext.Provider>
    )
}

export const useAPI = () => useContext(APIContext)
