Real dockview output. Do not edit by hand (only whitespace was changed, by Prettier).

How they were made: dockview-react 8.10.0 in Electron 45.2.3 (Windows 11, display scale 1,
content size 1440x900), served from app://bridgecast/ with src/renderer/popout.html. A throwaway
script (not committed) mounted DockviewReact (defaultRenderer="always", disableFloatingGroups)
with stub panels (component "stub") in the default arrangement. Its window-open handler returned
allow with webPreferences { sandbox: false, contextIsolation: true }.

  default.json  api.toJSON() of the default arrangement.
  popout.json   api.toJSON() after api.addPopoutGroup(api.getPanel('audio'),
                { popoutUrl: '/popout.html', position: { left: 100, top: 120, width: 480, height: 360 } }).

Shapes

  Top level: { grid, panels, activeGroup, popoutGroups? }. popoutGroups is absent when there is
  no pop-out.

  grid: { root, width, height, orientation: "HORIZONTAL" | "VERTICAL" }

  grid.root, a node:
    branch  { type: "branch", data: [node, ...], size }
    leaf    { type: "leaf", data: { views: [panelId, ...], activeView, id }, size }
  Direction is not stored per node. The root splits along grid.orientation and each level below
  alternates. A child's size is its length along its parent's split axis. The root's size is the
  cross axis (900 here, the height of a HORIZONTAL grid).

  panels[id]: { id, contentComponent, title }
  defaultRenderer="always" is a component option and is not written per panel.

  popoutGroups[i]: { data | grid, gridReferenceGroup, position: { left, top, width, height }, url }
    data    one group in the window: { views, activeView, id } (popout.json).
    grid    two or more groups in the window, instead of data: { root, width, height, orientation },
            same node shapes as above. Seen by moving "notes" to the right of "audio" in the
            pop-out; not kept as a fixture.
    gridReferenceGroup  id of the grid group the panel came from ("5"). That group stays in the grid.
    position  screen position of the window, with its INNER size: 480x360 asked, 464x295 written.
    url       "/popout.html", as passed in popoutUrl.

Known: restoring popout.json with fromJSON in a fresh page, then toJSON, wrote 448x230. Each
restore lost 16x65 (the window frame and menu bar of the throwaway window) because the saved inner
size is applied as the outer size.
