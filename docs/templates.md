# Templates

**New from template** (in the sidebar's **New** menu, the command palette, or **Pick a template** on an empty page) has two kinds.

- **Your templates** are pages you saved with **Save as template**.
- **Built-in templates** come in three groups. **Work** and **Home and study** make a page that holds linked databases, a dashboard and often a calendar. **Pages** make a single page to write in, or fill the empty page you are on and keep its title.

Choose a built-in template to see it filled with example records. You can switch between its dashboard, databases, views and calendar. Nothing is created until you choose **Use template**. Clear **Include the example records** to start empty.

Everything a template makes is ordinary: rename, change or delete any part of it. Example dates are counted from the day you create it.

## For developers

New templates are data, not code. Add a file to `src-tauri/src/databases/templates/recipes/`, list it in `FILES` in `recipe.rs`, and raise the count in `tests/template_cases.rs`. `pages.json` holds the page templates and `extras.json` holds the dashboards and extra examples of the templates written in Rust.

- Dates are days from today; `[from, to]` is a range. Options and linked records are given by name.
- Dashboard widgets fill rows from left to right. Each row must add up to 12 columns.
- The preview builds the real template in an in-memory workspace, so there is nothing separate to keep in step. The tests build every template with and without examples and fail on any wrong name.
- After a change, refresh the copy the web demo uses, from `src-tauri`:

```
cargo test --lib write_showcase_templates -- --ignored
```
