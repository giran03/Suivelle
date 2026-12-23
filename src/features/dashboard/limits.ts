/** What the backend accepts in one dashboard. A layout over these is refused whole, so they are checked before it changes. */
export const MAX_WIDGETS = 40;
export const MAX_FILTERS = 8;
export const TOO_MANY_WIDGETS = `A dashboard can hold ${MAX_WIDGETS} widgets. Remove one to add another.`;
export const TOO_MANY_FILTERS = `A dashboard can hold ${MAX_FILTERS} filters. Remove one to add another.`;
