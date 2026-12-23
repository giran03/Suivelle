# Dashboards

A dashboard is a page made of live widgets. Widgets show your databases, calendars, and pages. They never copy them, so a change anywhere shows up everywhere.

## Make one

- **New dashboard** in the sidebar's **New** menu or the command palette. Start blank, **From a database**, **Today**, **Project**, or from a template you saved.
- Type `/dashboard` in a page to make one there or show one you have. A dashboard made in a page stays out of the sidebar while a page shows it.
- **Save as template** is in the dashboard settings (the gear, while editing the layout). When you use a template you choose which databases it should show.
- The built-in [templates](templates.md) come with a dashboard already connected to their databases.

## Widgets

| Widget | Shows |
| --- | --- |
| Number | A count, sum, or average, with an optional target, comparison, trend, and colors by value |
| Chart | Bars, lines, areas, or pies |
| Linked view | A saved view of a database, live |
| Progress | How much is done, by status or by your own goal |
| Coming up | What is overdue and due next, from one or more databases, with calendar events if you like |
| Calendar | Today and the next few events |
| Quick add | A field that makes a new record |
| Text | Notes with headings, lists, and links |
| Page | A page you can edit in place |
| Links | Pages you choose, favorites, or recent pages |
| Section | A heading that collapses the widgets below it |

Each widget's `…` menu has its settings, **Duplicate**, **Copy to another dashboard…**, and **Remove**. You don't need to edit the layout for these. Copies show the same database as the original.

## Arrange

Choose **Edit layout**, then:

| Do this | To |
| --- | --- |
| Drag a widget's header | Move it. The outline shows where it lands |
| Drag its right edge, bottom edge, or corner | Resize it |
| Drop it on a widget of the same size | Swap the two |
| `Esc` while dragging | Put it back |
| Arrow keys on the handle | Move it |
| `Alt` and arrow keys on the handle | Resize it |
| `Ctrl+Z`, `Ctrl+Shift+Z` | Undo, redo |

**Tidy up** closes the gaps. Moving a section moves the widgets in it; an empty section takes in the widgets below where you drop it.

Narrow windows and panes use fewer columns. That layout is worked out from the full one, so moving and resizing need the wider view. Which sections are collapsed is remembered on each device.

## Filter

A dashboard filter applies to every widget whose database has a matching property. The filter shows how many widgets it reaches. Open it to match a property with another name, or to leave a database out. A widget can also ignore dashboard filters in its settings. Calendar widgets follow date filters only.

Click a bar, slice, point, or number to see its records. **Filter dashboard by this** adds a temporary filter, which is not saved until you choose **Save filters**.

## Lock and history

**Lock page** keeps the layout as it is. Filters are temporary there. Quick add and ticking off items still work, because they change the database and not the dashboard.

**Version history** in the page `…` menu previews and restores earlier layouts. It covers the layout, not the records.
