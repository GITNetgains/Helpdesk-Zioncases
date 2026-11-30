import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { readdirSync, readFileSync, rmSync } from "node:fs";

// Settings › Form options: the storefront form's wording, in the database
// (help-desk-form.server.ts), against a real (temporary) database.
vi.mock("../app/db.server", async () => {
  const { mkdtempSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { PrismaClient } = await import("@prisma/client");
  const dir = mkdtempSync(join(tmpdir(), "help-desk-form-options-"));
  (globalThis as { formOptionsDbDir?: string }).formOptionsDbDir = dir;
  return { default: new PrismaClient({ datasourceUrl: `file:${join(dir, "test.sqlite").replaceAll("\\", "/")}` }) };
});

import db from "../app/db.server";
import { cancelReasons, validateHelpDesk } from "../app/services/help-desk";
import { customerForm, formGroups, REFUND_DISCLAIMER, starterForm, starterFormRows } from "../app/services/help-desk-form";
import { addFormItem, deleteFormItem, loadCustomerForm, loadFormRows, moveFormItem, updateFormItem } from "../app/services/help-desk-form.server";
import { loadTaxonomy, updateTaxonomyItem } from "../app/services/help-desk-taxonomy.server";
import { requestSteps } from "../app/services/help-desk-steps";
import { renderRequestPage } from "../app/services/help-desk-request-page";

beforeAll(async () => {
  for (const migration of readdirSync("prisma/migrations").filter((name) => !name.endsWith(".toml")).sort()) {
    for (const statement of readFileSync(`prisma/migrations/${migration}/migration.sql`, "utf8").split(";").filter((value) => value.trim())) await db.$executeRawUnsafe(statement);
  }
});
afterAll(async () => {
  await db.$disconnect();
  rmSync((globalThis as { formOptionsDbDir?: string }).formOptionsDbDir!, { recursive: true, force: true });
});

let shopCount = 0;
const newShop = () => `form-${++shopCount}.myshopify.com`;
const find = async (shop: string, kind: string, key: string, parent?: string) =>
  (await loadFormRows(db, shop)).find((row) => row.kind === kind && row.key === key && (parent === undefined || row.parent === parent))!;

describe("The form's wording in the database", () => {
  it("starts as the app's own form, unchanged", async () => {
    const shop = newShop();
    expect(starterForm().groups).toEqual(formGroups);
    // Saved, then read back: exactly the same form.
    expect((await loadCustomerForm(db, shop)).groups).toEqual(formGroups);
    expect(await loadFormRows(db, shop)).toHaveLength(starterFormRows().length);
    const form = await loadCustomerForm(db, shop);
    expect(form).toMatchObject({ cancelReasons, cancelOther: "Other", refundDisclaimer: REFUND_DISCLAIMER });
    // Keys are the starting wording, unique in each list.
    const keys = starterFormRows().map((row) => `${row.kind}|${row.parent}|${row.key}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("renames, describes, reorders and turns off options; the request is filed the same way", async () => {
    const shop = newShop();
    const cancel = await find(shop, "formOption", "Cancel Order", "Orders");
    expect(await updateFormItem(db, shop, cancel.id, { label: "Cancel my order", description: "Before it ships.", extra: "Tell us why" })).toEqual({ errors: {} });
    const lost = await find(shop, "formOption", "Lost Package", "Orders");
    await moveFormItem(db, shop, lost.id, "up");
    await updateFormItem(db, shop, (await find(shop, "formOption", "Track Order", "Orders")).id, { enabled: false });
    const orders = (await loadCustomerForm(db, shop)).groups.find((group) => group.key === "Orders")!;
    const starter = formGroups.find((group) => group.key === "Orders")!;
    expect(orders.options.map((option) => option.key)).toEqual(["Cancel Order", "Modify Address", "Edit Existing Order", "Lost Package", "Add Expedited Shipping"]);
    const renamed = orders.options.find((option) => option.key === "Cancel Order")!;
    expect(renamed).toMatchObject({ label: "Cancel my order", description: "Before it ships.", placeholder: "Tell us why", flow: "cancel" });
    const before = starter.options.find((option) => option.key === "Cancel Order")!;
    expect([renamed.category, renamed.subcategory, renamed.preset]).toEqual([before.category, before.subcategory, before.preset]);
    // An article's button still finds it, and the steps use the new wording.
    expect(requestSteps("Orders › Cancel Order", (await loadCustomerForm(db, shop)).groups).join(" ")).toContain("Cancel my order");
  });

  it("keeps the form usable: names stay distinct, and a list keeps one choice", async () => {
    const shop = newShop();
    const cancel = await find(shop, "formOption", "Cancel Order", "Orders");
    expect((await updateFormItem(db, shop, cancel.id, { label: "Lost Package" })).errors.label).toBeTruthy();
    expect((await updateFormItem(db, shop, cancel.id, { label: "  " })).errors.label).toBeTruthy();
    const wholesale = (await loadFormRows(db, shop)).filter((row) => row.kind === "formOption" && row.parent === "Wholesale Queries");
    for (const row of wholesale.slice(1)) expect(await updateFormItem(db, shop, row.id, { enabled: false })).toEqual({ errors: {} });
    expect((await updateFormItem(db, shop, wholesale[0].id, { enabled: false })).errors.form).toContain("at least one");
    // "What happened?" choices are always offered.
    const kind = (await loadFormRows(db, shop)).find((row) => row.kind === "formKind")!;
    await updateFormItem(db, shop, kind.id, { enabled: false, label: "It arrived broken" });
    expect(await find(shop, "formKind", kind.key)).toMatchObject({ enabled: true, label: "It arrived broken" });
    const issues = (await loadCustomerForm(db, shop)).groups.find((group) => group.key === "Product Issues")!;
    expect(issues.options.flatMap((option) => option.kinds ?? []).map((entry) => entry.label)).toContain("It arrived broken");
    // The app's own can't be deleted, only turned off.
    expect((await deleteFormItem(db, shop, cancel.id)).errors.form).toBeTruthy();
  });

  it("the store's own cancel reasons are offered and checked", async () => {
    const shop = newShop();
    expect(await addFormItem(db, shop, { kind: "cancelReason", label: "Found it locally" })).toEqual({ errors: {} });
    expect((await addFormItem(db, shop, { kind: "cancelReason", label: "Duplicate order" })).errors.label).toBeTruthy();
    expect((await addFormItem(db, shop, { kind: "formOption", label: "Anything" })).errors.form).toBeTruthy();
    await updateFormItem(db, shop, (await find(shop, "cancelReason", "Other")).id, { label: "Something else" });
    await updateFormItem(db, shop, (await find(shop, "cancelReason", "Found a better price")).id, { enabled: false });
    const form = await loadCustomerForm(db, shop);
    expect(form.cancelReasons).toContain("Found it locally");
    expect(form.cancelReasons).not.toContain("Found a better price");
    expect(form.cancelOther).toBe("Something else");
    const cancelling = { name: "Sandy", email: "sandy@example.com", topic: "Order Inquiry", orderNumber: "1024", orderType: "Update order", update: "Cancel Order" };
    expect(validateHelpDesk({ ...cancelling, cancelReason: "Found it locally" }, [], [], [], form).cancelReason).toBeUndefined();
    expect(validateHelpDesk({ ...cancelling, cancelReason: "Found a better price" }, [], [], [], form).cancelReason).toBeTruthy();
    expect(validateHelpDesk({ ...cancelling, cancelReason: "Something else" }, [], [], [], form).details).toBeTruthy();
    // The store's own can be deleted.
    expect(await deleteFormItem(db, shop, (await find(shop, "cancelReason", "Found it locally")).id)).toEqual({ errors: {} });
    expect((await loadCustomerForm(db, shop)).cancelReasons).not.toContain("Found it locally");
  });

  it("leaves the categories alone, and the categories' editor can't change the form", async () => {
    const shop = newShop();
    const taxonomy = await loadTaxonomy(db, shop);
    await loadFormRows(db, shop);
    expect(await loadTaxonomy(db, shop)).toEqual(taxonomy);
    const option = await find(shop, "formOption", "Cancel Order", "Orders");
    expect((await updateTaxonomyItem(db, shop, option.id, { label: "Hacked" })).errors.form).toBeTruthy();
    expect((await find(shop, "formOption", "Cancel Order", "Orders")).label).toBe("Cancel Order");
  });

  it("the request page shows the store's refund wording and cancel reasons", async () => {
    const shop = newShop();
    await updateFormItem(db, shop, (await find(shop, "formText", "refundDisclaimer")).id, { description: "Refunds go out within 3 days of approval." });
    await addFormItem(db, shop, { kind: "cancelReason", label: "Found it locally" });
    const form = await loadCustomerForm(db, shop);
    const ticket = {
      id: "t1", number: 1, status: "In Progress", channel: "form", name: "Sandy Lee", email: "sandy@example.com", topic: "Returns & Exchanges", accessToken: "a".repeat(48),
      details: JSON.stringify({ orderNumber: "1024", resolution: "Refund" }), createdAt: new Date(), messages: [],
    };
    const html = renderRequestPage(ticket as never, { imageCounts: new Map(), requestImages: 0, products: [], receivedProducts: [], canReply: true, maxImages: 3, maxLength: 5000, form });
    expect(html).toContain("Refunds go out within 3 days of approval.");
    expect(JSON.parse(html.match(/<script type="application\/json" id="hdt-cancel-reasons">([\s\S]*?)<\/script>/)![1])).toContain("Found it locally");
    expect(html.replace(/^\{% layout 'theme' %\}/, "")).not.toMatch(/\{\{|\{%/);
  });

  it("an option turned off everywhere hides its topic", () => {
    const rows = starterFormRows().map((row) => (row.kind === "formOption" && row.parent === "Affiliate Queries" ? { ...row, enabled: false } : row));
    expect(customerForm(rows).groups.map((group) => group.key)).not.toContain("Affiliate Queries");
  });
});
