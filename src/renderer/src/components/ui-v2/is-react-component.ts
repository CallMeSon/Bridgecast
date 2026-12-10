import type React from 'react'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ReactComponent = React.FC<any> | React.ComponentClass<any, any>

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function isFunctionComponent(component: any): component is React.FC<any> {
  return typeof component === 'function'
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function isClassComponent(component: any): component is React.ComponentClass<any, any> {
  return (
    typeof component === 'function' &&
    Boolean(component.prototype) &&
    (Boolean(component.prototype.isReactComponent) || Boolean(component.prototype.render))
  )
}

export function isForwardRefComponent(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  component: any
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
): component is React.ForwardRefExoticComponent<any> {
  return (
    typeof component === 'object' &&
    component !== null &&
    '$$typeof' in component &&
    String(component.$$typeof) === 'Symbol(react.forward_ref)'
  )
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function isReactComponent(component: any): component is ReactComponent {
  return (
    isFunctionComponent(component) ||
    isForwardRefComponent(component) ||
    isClassComponent(component)
  )
}
