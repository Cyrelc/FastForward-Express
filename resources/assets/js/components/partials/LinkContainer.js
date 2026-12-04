import {LinkContainer as BootstrapLinkContainer} from 'react-router-bootstrap'
import {parsePath} from 'react-router'

/**
 * react-router-bootstrap turns a string `to` into {pathname: to} without parsing it, so a link such as
 * '/appSettings#scheduling' or '/bills?x=1' puts the hash or query in the pathname, which React Router 7
 * rejects. Parse strings into {pathname, search, hash} first.
 */
export default function LinkContainer({to, ...props}) {
    return <BootstrapLinkContainer to={typeof to === 'string' ? parsePath(to) : to} {...props} />
}
