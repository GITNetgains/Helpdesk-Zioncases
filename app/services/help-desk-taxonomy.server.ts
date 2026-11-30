import type { PrismaClient } from "@prisma/client";
import { starterTaxonomy, type Taxonomy, type TaxonomyItem, type TaxonomyKind } from "./help-desk-taxonomy";

// Each store's ticket classification, in the database (HelpDeskTaxonomyItem):
// categories with their sub-categories, root causes with the team that can fix
// each, and resolutions. The app's starting list is saved there the first time
// (and anything the app adds to it later); from then on the team edits it in
// Settings › Categories. Tickets store each item's key, which never changes,
// so renaming an item never breaks a ticket, a filter or a report.

export const MAX_TAXONOMY_LABEL = 60;
export const MAX_TAXONOMY_DESCRIPTION = 300;
const MAX_ITEMS = 400;
// The table also holds the storefront form's wording (help-desk-form.server.ts), under its own kinds.
const TAXONOMY_KINDS: TaxonomyKind[] = ["category", "subcategory", "rootCause", "resolution"];

type Row = { id: string; kind: string; key: string; parent: string; label: string; description: string; team: string; position: number; enabled: boolean; starter: boolean };

// The starting list as rows, in its order.
function starterRows() {
  const rows: Omit<Row, "id">[] = [];
  starterTaxonomy.categories.forEach((category, index) => {
    rows.push({ kind: "category", key: category.key, parent: "", label: category.label, description: category.description, team: "", position: index, enabled: true, starter: true });
    category.subcategories.forEach((sub, subIndex) => rows.push({ kind: "subcategory", key: sub.key, parent: category.key, label: sub.label, description: "", team: "", position: subIndex, enabled: true, starter: true }));
  });
  starterTaxonomy.rootCauses.forEach((cause, index) => rows.push({ kind: "rootCause", key: cause.key, parent: "", label: cause.label, description: "", team: cause.team, position: index, enabled: true, starter: true }));
  starterTaxonomy.resolutions.forEach((resolution, index) => rows.push({ kind: "resolution", key: resolution.key, parent: "", label: resolution.label, description: "", team: "", position: index, enabled: true, starter: true }));
  return rows;
}
const rowKey = (row: { kind: string; parent: string; key: string }) => `${row.kind}|${row.parent}|${row.key}`;

// Saves what's missing of the starting list. Never changes what's there, so the team's edits stay.
export async function ensureTaxonomy(db: PrismaClient, shop: string) {
  const have = new Set((await db.helpDeskTaxonomyItem.findMany({ where: { shop, kind: { in: TAXONOMY_KINDS } }, select: { kind: true, parent: true, key: true } })).map(rowKey));
  const missing = starterRows().filter((row) => !have.has(rowKey(row)));
  if (!missing.length) return;
  // One at a time, so two screens opening together can't both add the same item.
  for (const row of missing) {
    await db.helpDeskTaxonomyItem.upsert({ where: { shop_kind_parent_key: { shop, kind: row.kind, parent: row.parent, key: row.key } }, update: {}, create: { shop, ...row } });
  }
}

const item = (row: Row): TaxonomyItem => ({ id: row.id, key: row.key, label: row.label, enabled: row.enabled, starter: row.starter });

// The store's list, in order.
export async function loadTaxonomy(db: PrismaClient, shop: string): Promise<Taxonomy> {
  await ensureTaxonomy(db, shop);
  const rows = await db.helpDeskTaxonomyItem.findMany({ where: { shop, kind: { in: TAXONOMY_KINDS } }, orderBy: [{ position: "asc" }, { createdAt: "asc" }] });
  const of = (kind: TaxonomyKind) => rows.filter((row) => row.kind === kind);
  return {
    categories: of("category").map((row) => ({ ...item(row), description: row.description, subcategories: of("subcategory").filter((sub) => sub.parent === row.key).map(item) })),
    rootCauses: of("rootCause").map((row) => ({ ...item(row), team: row.team })),
    resolutions: of("resolution").map(item),
  };
}

export type TaxonomyResult = { errors: Record<string, string> };
const clean = (value: string, max: number) => value.replace(/\s+/g, " ").trim().slice(0, max + 1);

// Renames an item, rewrites its description or team, or turns it on or off.
export async function updateTaxonomyItem(db: PrismaClient, shop: string, id: string, input: { label?: string; description?: string; team?: string; enabled?: boolean }): Promise<TaxonomyResult> {
  const row = await db.helpDeskTaxonomyItem.findFirst({ where: { id, shop, kind: { in: TAXONOMY_KINDS } } });
  if (!row) return { errors: { form: "This item no longer exists. Reload the page." } };
  const label = input.label === undefined ? row.label : clean(input.label, MAX_TAXONOMY_LABEL);
  if (!label) return { errors: { label: "Enter a name." } };
  if (label.length > MAX_TAXONOMY_LABEL) return { errors: { label: `Use no more than ${MAX_TAXONOMY_LABEL} characters.` } };
  const description = input.description === undefined ? row.description : clean(input.description, MAX_TAXONOMY_DESCRIPTION);
  if (description.length > MAX_TAXONOMY_DESCRIPTION) return { errors: { description: `Use no more than ${MAX_TAXONOMY_DESCRIPTION} characters.` } };
  const team = input.team === undefined ? row.team : clean(input.team, MAX_TAXONOMY_LABEL);
  if (row.kind === "rootCause" && !team) return { errors: { team: "Enter the team that can fix it." } };
  if (team.length > MAX_TAXONOMY_LABEL) return { errors: { team: `Use no more than ${MAX_TAXONOMY_LABEL} characters.` } };
  const sameName = await db.helpDeskTaxonomyItem.findFirst({ where: { shop, kind: row.kind, parent: row.parent, label, id: { not: row.id } }, select: { id: true } });
  if (sameName) return { errors: { label: "There's already one with this name." } };
  await db.helpDeskTaxonomyItem.update({ where: { id: row.id }, data: { label, description, team, enabled: input.enabled ?? row.enabled } });
  return { errors: {} };
}

// Adds the team's own category, sub-category, root cause or resolution, at the end of its list.
export async function addTaxonomyItem(db: PrismaClient, shop: string, input: { kind: string; parent?: string; label: string; description?: string; team?: string }): Promise<TaxonomyResult> {
  const kinds: TaxonomyKind[] = ["category", "subcategory", "rootCause", "resolution"];
  const kind = input.kind as TaxonomyKind;
  if (!kinds.includes(kind)) return { errors: { form: "Choose what to add." } };
  const label = clean(input.label, MAX_TAXONOMY_LABEL);
  if (!label) return { errors: { label: "Enter a name." } };
  if (label.length > MAX_TAXONOMY_LABEL) return { errors: { label: `Use no more than ${MAX_TAXONOMY_LABEL} characters.` } };
  const team = clean(input.team ?? "", MAX_TAXONOMY_LABEL);
  if (kind === "rootCause" && !team) return { errors: { team: "Enter the team that can fix it." } };
  const description = clean(input.description ?? "", MAX_TAXONOMY_DESCRIPTION);
  if (description.length > MAX_TAXONOMY_DESCRIPTION) return { errors: { description: `Use no more than ${MAX_TAXONOMY_DESCRIPTION} characters.` } };
  const parent = kind === "subcategory" ? (input.parent ?? "") : "";
  if (kind === "subcategory" && !(await db.helpDeskTaxonomyItem.findFirst({ where: { shop, kind: "category", key: parent }, select: { id: true } }))) {
    return { errors: { form: "That category no longer exists. Reload the page." } };
  }
  if (await db.helpDeskTaxonomyItem.count({ where: { shop, kind: { in: kinds } } }) >= MAX_ITEMS) return { errors: { form: `You can have up to ${MAX_ITEMS} items.` } };
  // The name is the key: unique among its kind (and category), including names it had before.
  const taken = await db.helpDeskTaxonomyItem.findFirst({ where: { shop, kind, parent, OR: [{ key: label }, { label }] }, select: { id: true } });
  if (taken) return { errors: { label: "There's already one with this name." } };
  const last = await db.helpDeskTaxonomyItem.findFirst({ where: { shop, kind, parent }, orderBy: { position: "desc" }, select: { position: true } });
  await db.helpDeskTaxonomyItem.create({ data: { shop, kind, parent, key: label, label, description, team, position: (last?.position ?? -1) + 1, starter: false } });
  return { errors: {} };
}

// Deletes one the team added and no ticket uses. The starting list's items are
// only turned off, so every ticket and report keeps its meaning.
export async function deleteTaxonomyItem(db: PrismaClient, shop: string, id: string): Promise<TaxonomyResult> {
  const row = await db.helpDeskTaxonomyItem.findFirst({ where: { id, shop, kind: { in: TAXONOMY_KINDS } } });
  if (!row) return { errors: {} };
  if (row.starter) return { errors: { form: "Items from the starting list can be turned off, not deleted." } };
  const field = { category: "category", subcategory: "subcategory", rootCause: "rootCause", resolution: "resolutionType" }[row.kind as TaxonomyKind];
  const used = await db.helpDeskTicket.count({ where: { shop, [field]: row.key, ...(row.kind === "subcategory" ? { category: row.parent } : {}) } });
  if (used) return { errors: { form: `${used} ticket${used === 1 ? " uses" : "s use"} it. Turn it off instead, so they keep it.` } };
  await db.$transaction([
    ...(row.kind === "category" ? [db.helpDeskTaxonomyItem.deleteMany({ where: { shop, kind: "subcategory", parent: row.key } })] : []),
    db.helpDeskTaxonomyItem.delete({ where: { id: row.id } }),
  ]);
  return { errors: {} };
}

// Moves an item one place up or down its list.
export async function moveTaxonomyItem(db: PrismaClient, shop: string, id: string, direction: "up" | "down"): Promise<TaxonomyResult> {
  const row = await db.helpDeskTaxonomyItem.findFirst({ where: { id, shop, kind: { in: TAXONOMY_KINDS } } });
  if (!row) return { errors: {} };
  const siblings = await db.helpDeskTaxonomyItem.findMany({ where: { shop, kind: row.kind, parent: row.parent }, orderBy: [{ position: "asc" }, { createdAt: "asc" }], select: { id: true } });
  const from = siblings.findIndex((entry) => entry.id === row.id);
  const to = direction === "up" ? from - 1 : from + 1;
  if (to < 0 || to >= siblings.length) return { errors: {} };
  [siblings[from], siblings[to]] = [siblings[to], siblings[from]];
  await db.$transaction(siblings.map((entry, index) => db.helpDeskTaxonomyItem.update({ where: { id: entry.id }, data: { position: index } })));
  return { errors: {} };
}
