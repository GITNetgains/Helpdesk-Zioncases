import type { PrismaClient } from "@prisma/client";
import { customerForm, FIXED_FORM_KINDS, FORM_KINDS, OPEN_FORM_LISTS, starterFormRows, type CustomerForm, type FormKind, type FormRow } from "./help-desk-form";

// The storefront form's wording, per store, in the database: the same table as
// the store's categories (HelpDeskTaxonomyItem), with the form's own kinds
// (see help-desk-form.ts). The app's wording is saved the first time, and
// anything the app adds later; from then on the store edits it in Settings ›
// Form options. Each row's key is its starting wording, which never changes.

export const MAX_FORM_LABEL = 80;
export const MAX_FORM_TEXT = 300;
const MAX_LIST = 30;

// Shops whose starting rows are saved, since this server started.
const ensured = new Set<string>();

// Saves what's missing of the app's wording. Never changes what's there, so the store's edits stay.
export async function ensureForm(db: PrismaClient, shop: string) {
  if (ensured.has(shop)) return;
  const have = new Set((await db.helpDeskTaxonomyItem.findMany({ where: { shop, kind: { in: [...FORM_KINDS] } }, select: { kind: true, parent: true, key: true } }))
    .map((row) => `${row.kind}|${row.parent}|${row.key}`));
  for (const row of starterFormRows().filter((entry) => !have.has(`${entry.kind}|${entry.parent}|${entry.key}`))) {
    const { kind, key, parent, label, description, extra, position } = row;
    await db.helpDeskTaxonomyItem.upsert({
      where: { shop_kind_parent_key: { shop, kind, parent, key } }, update: {},
      create: { shop, kind, key, parent, label, description, team: extra, position, enabled: true, starter: true },
    });
  }
  ensured.add(shop);
}

// The store's rows, in order. The row's team column holds an option's placeholder.
export async function loadFormRows(db: PrismaClient, shop: string): Promise<(FormRow & { id: string; starter: boolean })[]> {
  await ensureForm(db, shop);
  const rows = await db.helpDeskTaxonomyItem.findMany({ where: { shop, kind: { in: [...FORM_KINDS] } }, orderBy: [{ position: "asc" }, { createdAt: "asc" }] });
  return rows.map(({ id, kind, key, parent, label, description, team, position, enabled, starter }) =>
    ({ id, kind: kind as FormKind, key, parent, label, description, extra: team, position, enabled, starter }));
}

// What the storefront form offers this store's customers.
export async function loadCustomerForm(db: PrismaClient, shop: string): Promise<CustomerForm> {
  return customerForm(await loadFormRows(db, shop));
}

export type FormResult = { errors: Record<string, string> };
const clean = (value: string, max: number) => value.replace(/\s+/g, " ").trim().slice(0, max + 1);
const formRow = (db: PrismaClient, shop: string, id: string) => db.helpDeskTaxonomyItem.findFirst({ where: { id, shop, kind: { in: [...FORM_KINDS] } } });

// Rewords a row, or turns it on or off.
export async function updateFormItem(db: PrismaClient, shop: string, id: string, input: { label?: string; description?: string; extra?: string; enabled?: boolean }): Promise<FormResult> {
  const row = await formRow(db, shop, id);
  if (!row) return { errors: { form: "This item no longer exists. Reload the page." } };
  const kind = row.kind as FormKind;
  const label = input.label === undefined ? row.label : clean(input.label, MAX_FORM_LABEL);
  if (!label) return { errors: { label: "Enter the wording." } };
  if (label.length > MAX_FORM_LABEL) return { errors: { label: `Use no more than ${MAX_FORM_LABEL} characters.` } };
  const description = input.description === undefined ? row.description : clean(input.description, MAX_FORM_TEXT);
  if (description.length > MAX_FORM_TEXT) return { errors: { description: `Use no more than ${MAX_FORM_TEXT} characters.` } };
  if (kind === "formText" && !description) return { errors: { description: "Enter the wording." } };
  const extra = input.extra === undefined ? row.team : clean(input.extra, MAX_FORM_TEXT);
  if (extra.length > MAX_FORM_TEXT) return { errors: { extra: `Use no more than ${MAX_FORM_TEXT} characters.` } };
  const enabled = FIXED_FORM_KINDS.includes(kind) ? true : input.enabled ?? row.enabled;
  // Customers tell choices apart by their wording.
  if (kind !== "formText") {
    const sameName = await db.helpDeskTaxonomyItem.findFirst({ where: { shop, kind: row.kind, parent: row.parent, label, id: { not: row.id } }, select: { id: true } });
    if (sameName) return { errors: { label: "Another choice here already says this." } };
  }
  // The form always offers something.
  if (!enabled && row.enabled) {
    const on = await db.helpDeskTaxonomyItem.count({ where: { shop, kind: row.kind, parent: row.parent, enabled: true } });
    if (on <= 1) return { errors: { form: "Keep at least one turned on." } };
  }
  await db.helpDeskTaxonomyItem.update({ where: { id: row.id }, data: { label, description, team: extra, enabled } });
  return { errors: {} };
}

// Adds the store's own cancel reason or place of purchase, at the end of its list.
export async function addFormItem(db: PrismaClient, shop: string, input: { kind: string; label: string }): Promise<FormResult> {
  const kind = input.kind as FormKind;
  if (!OPEN_FORM_LISTS.includes(kind)) return { errors: { form: "Choose what to add." } };
  // The app's own first, so a new one can't take one of their names.
  await ensureForm(db, shop);
  const label = clean(input.label, MAX_FORM_LABEL);
  if (!label) return { errors: { label: "Enter the wording." } };
  if (label.length > MAX_FORM_LABEL) return { errors: { label: `Use no more than ${MAX_FORM_LABEL} characters.` } };
  if (await db.helpDeskTaxonomyItem.count({ where: { shop, kind } }) >= MAX_LIST) return { errors: { form: `You can have up to ${MAX_LIST}.` } };
  const taken = await db.helpDeskTaxonomyItem.findFirst({ where: { shop, kind, parent: "", OR: [{ key: label }, { label }] }, select: { id: true } });
  if (taken) return { errors: { label: "There's already one with this wording." } };
  const last = await db.helpDeskTaxonomyItem.findFirst({ where: { shop, kind, parent: "" }, orderBy: { position: "desc" }, select: { position: true } });
  await db.helpDeskTaxonomyItem.create({ data: { shop, kind, parent: "", key: label, label, position: (last?.position ?? -1) + 1, starter: false } });
  return { errors: {} };
}

// Deletes one the store added. The app's own are only turned off.
export async function deleteFormItem(db: PrismaClient, shop: string, id: string): Promise<FormResult> {
  const row = await formRow(db, shop, id);
  if (!row) return { errors: {} };
  if (row.starter) return { errors: { form: "The app's own choices can be turned off, not deleted." } };
  await db.helpDeskTaxonomyItem.delete({ where: { id: row.id } });
  return { errors: {} };
}

// Moves a row one place up or down its list.
export async function moveFormItem(db: PrismaClient, shop: string, id: string, direction: "up" | "down"): Promise<FormResult> {
  const row = await formRow(db, shop, id);
  if (!row) return { errors: {} };
  const siblings = await db.helpDeskTaxonomyItem.findMany({ where: { shop, kind: row.kind, parent: row.parent }, orderBy: [{ position: "asc" }, { createdAt: "asc" }], select: { id: true } });
  const from = siblings.findIndex((entry) => entry.id === row.id);
  const to = direction === "up" ? from - 1 : from + 1;
  if (to < 0 || to >= siblings.length) return { errors: {} };
  [siblings[from], siblings[to]] = [siblings[to], siblings[from]];
  await db.$transaction(siblings.map((entry, index) => db.helpDeskTaxonomyItem.update({ where: { id: entry.id }, data: { position: index } })));
  return { errors: {} };
}
