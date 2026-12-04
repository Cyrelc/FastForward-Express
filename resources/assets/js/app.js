import React from 'react'
import ReactDOM from 'react-dom/client'
import {ThemeProvider, createTheme} from '@mui/material/styles'
import {createBrowserRouter, RouterProvider} from 'react-router'
import {ToastContainer} from 'react-toastify'

import {APIProvider} from './contexts/APIContext'
import {ListsProvider} from './contexts/ListsContext'
import {UserProvider} from './contexts/UserContext'

import App from './components/partials/App'
// Shared helpers; also installs Array.prototype.sortBy
import './public/utils'
/**
 * First we will load all of this project's JavaScript dependencies which
 * includes React and other helpers. It's a great starting point while
 * building robust, powerful web applications using React + Laravel.
 */
const root = ReactDOM.createRoot(document.getElementById('reactDiv'));
/**
 * Next, we will create a fresh React component instance and attach it to
 * the page. Then, you may begin adding components to this application
 * or customize the JavaScript scaffolding to fit your unique needs.
 */

const darkTheme = createTheme({
    components: {
        MuiTableBody: {
            styleOverrides: {
                root: {
                    '& tr:nth-of-type(odd) > td': {
                        backgroundColor: '#404040'
                    }
                }
            }
        }
    },
    palette: {
        mode: 'dark',
    }
})

// One catch-all route renders the whole app, and the app's own <Routes> (partials/Router.js) match the
// pages inside it. A data router (createBrowserRouter) rather than <BrowserRouter> is what makes
// useBlocker work, which Ratesheet uses to warn before leaving with unsaved map changes.
// APIProvider sits inside the router so APIService can navigate (e.g. to /error404)
const Root = () =>
    <APIProvider>
        <UserProvider>
            <ListsProvider>
                <ThemeProvider theme={darkTheme}>
                    <ToastContainer theme='dark'/>
                    <App />
                </ThemeProvider>
            </ListsProvider>
        </UserProvider>
    </APIProvider>

const router = createBrowserRouter([{path: '*', element: <Root />}], {basename: '/app'})

root.render(<RouterProvider router={router} />)
