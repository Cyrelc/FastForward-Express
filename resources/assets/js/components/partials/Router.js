import {lazy, Suspense} from 'react'
import {Navigate, Route, Routes} from 'react-router'
import {Col, Row} from 'react-bootstrap'

import {useUser} from '../../contexts/UserContext'

import Account from '../accounts/Account'
import Accounts from '../accounts/Accounts'
import AccountsPayableReceivable from '../admin/AccountsPayableReceivable'
import AdminDashboard from '../dashboards/AdminDashboard'
import AppSettings from '../admin/AppSettings'
import Bill from '../bills/Bill'
import Bills from '../bills/Bills'
import Charts from '../bills/Charts'
import Chargebacks from '../employees/Chargebacks'
import Dispatch from '../dispatch/Dispatch'
import Employee from '../employees/Employee'
import Employees from '../employees/Employees'
import GenerateInvoices from '../invoices/GenerateInvoices'
import GenerateManifests from '../manifests/GenerateManifests'
import Invoice from '../invoices/Invoice'
import Invoices from '../invoices/Invoices'
import Manifest from '../manifests/Manifest'
import Manifests from '../manifests/Manifests'
import LoadingSpinner from './LoadingSpinner'
import PageNotFound from './PageNotFound'
import Search from '../search/Search'
import UserSettings from '../users/UserSettings'

// Admin-only page carrying ~1.2 MB of its own libraries (query builder, mathjs, terra-draw, moment),
// so it is split into a separate file that downloads the first time someone opens a ratesheet
const Ratesheet = lazy(() => import(/* webpackChunkName: "ratesheet" */ '../ratesheets/Ratesheet'))

export default function Router(props) {
    const {authenticatedUser} = useUser()

    const {front_end_permissions: frontEndPermissions} = authenticatedUser

    return (
        <main style={{maxHeight: '100vh', overflowY: 'auto', overflowX: 'hidden', width: '100%'}}>
            <Row className='justify-content-md-center'>
                <Col md={12}>
                    <Suspense fallback={<LoadingSpinner />}>
                        {/* Paths ending in /* also match sub-paths, as v5's non-exact routes did (e.g. /bills/create/bulk reaches Bill with billId 'create') */}
                        <Routes>
                            <Route path='/' element={<Navigate to={props.homePage} replace />} />
                            <Route path='/error404' element={<PageNotFound />} />
                            <Route path='/search' element={<Search />} />
                            <Route path='/user_settings' element={<UserSettings />} />
                            {frontEndPermissions.accounts.viewAny &&
                                <Route path='/accounts' element={<Accounts />} />
                            }
                            {frontEndPermissions.accounts.create &&
                                <Route path='/accounts/create' element={<Account />} />
                            }
                            {frontEndPermissions.accounts.viewAny &&
                                <Route path='/accounts/:accountId' element={<Account />} />
                            }
                            {frontEndPermissions.appSettings.edit &&
                                <Route path='/accountsPayable' element={<AccountsPayableReceivable version='Payable' />} />
                            }
                            {frontEndPermissions.appSettings.edit &&
                                <Route path='/accountsReceivable' element={<AccountsPayableReceivable version='Receivable' />} />
                            }
                            {frontEndPermissions.appSettings.edit &&
                                <Route path='/appSettings' element={<AppSettings />} />
                            }
                            {frontEndPermissions.bills.viewAny &&
                                <Route path='/bills' element={<Bills />} />
                            }
                            {frontEndPermissions.appSettings.edit &&
                                <Route path='/bills/trend/*' element={<Charts />} />
                            }
                            {frontEndPermissions.bills.create &&
                                <Route path='/bills/create' element={<Bill />} />
                            }
                            {frontEndPermissions.bills.viewAny &&
                                <Route path='/bills/:billId/*' element={<Bill />} />
                            }
                            {frontEndPermissions.chargebacks.viewAny &&
                                <Route path='/chargebacks' element={<Chargebacks />} />
                            }
                            {frontEndPermissions.bills.dispatch &&
                                <Route path='/dispatch/*' element={<Dispatch />} />
                            }
                            {frontEndPermissions.appSettings.edit &&
                                <Route path='/adminDashboard' element={<AdminDashboard />} />
                            }
                            {frontEndPermissions.invoices.viewAny &&
                                <Route path='/invoices' element={<Invoices />} />
                            }
                            {frontEndPermissions.invoices.create &&
                                <Route path='/invoices/generate' element={<GenerateInvoices />} />
                            }
                            {frontEndPermissions.invoices.viewAny &&
                                <Route path='/invoices/:invoiceId/*' element={<Invoice />} />
                            }
                            {frontEndPermissions.employees.viewAll &&
                                <Route path='/employees' element={<Employees />} />
                            }
                            {frontEndPermissions.employees.create &&
                                <Route path='/employees/create/*' element={<Employee />} />
                            }
                            {frontEndPermissions.employees.viewAny &&
                                <Route path='/employees/:employeeId/*' element={<Employee />} />
                            }
                            {frontEndPermissions.manifests.create &&
                                <Route path='/manifests/generate' element={<GenerateManifests />} />
                            }
                            {frontEndPermissions.manifests.viewAny &&
                                <Route path='/manifests/:manifestId' element={<Manifest />} />
                            }
                            {frontEndPermissions.manifests.viewAny &&
                                <Route path='/manifests' element={<Manifests />} />
                            }
                            {frontEndPermissions.appSettings.edit &&
                                <Route path='/ratesheets/create/*' element={<Ratesheet />} />
                            }
                            {frontEndPermissions.appSettings.edit &&
                                <Route path='/ratesheets/:ratesheetId/*' element={<Ratesheet />} />
                            }
                        </Routes>
                    </Suspense>
                </Col>
            </Row>
        </main>
    )
}

