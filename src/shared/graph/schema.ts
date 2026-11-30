// The graph keeps no tables of its own: it draws the entries and their links. Its older tables are dropped by its
// migration step `drop_old_graph`, from which drizzle-kit reads that they are gone.

export const graph_tables = [];
