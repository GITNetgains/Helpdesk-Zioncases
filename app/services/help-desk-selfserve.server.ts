import type { PrismaClient } from "@prisma/client";
import { ADDRESS_FIELDS, addressLines, cancelScopes, editActions, type ShippingAddress } from "./help-desk";
import { addressErrors, updateAddressInShopify } from "./help-desk-address.server";
import { cancelOrderInShopify } from "./help-desk-cancel.server";
import { applyOrderEdit, cleanOps, previewOrderEdit, warehouseChecks, type EditOps, type EditTotals } from "./help-desk-edit.server";
import { findOrder, productVariants, type OrderDetails } from "./help-desk-orders.server";
import { queueEmail } from "./help-desk-outbox.server";

// Self-service in the request page's chat: while an order is still at the
// warehouse, the customer changes its shipping address, cancels it, or changes
// its items there and then, without waiting for the team. Each runs the same
// checks and the same Shopify (and ShipStation) updates the team's buttons do
// (help-desk-address/-cancel/-edit.server.ts), as a request on the ticket that
// is decided at once. When anything stops it (the order shipped, a label was
// bought, the order was placed with another email, Shopify said no), the
// request stays on the ticket, Pending, for the team, and the customer is told.

type AdminClient = { graphql: (query: string, options?: { variables?: Record<string, unknown> }) => Promise<Response> };
export const SELF_SERVICE_AUTHOR = "Customer (self-service)";

export type SelfServiceItem = {
  lineItemId: string; title: string; variant: string; quantity: number; image: string;
  // The product's other variants (colour, size...) to change to; empty when it has none.
  variants: { id: string; title: string; price: string; available: boolean }[];
};
export type SelfServiceOptions = {
  available: boolean;
  // Why it can't be changed here (shown to the customer): the team can still help.
  reason: string;
  order: { name: string; total: string; address: ShippingAddress | null; addressText: string; items: SelfServiceItem[] } | null;
};
export type SelfServiceResult = { ok: boolean; message: string; errors?: Record<string, string>; totals?: EditTotals; team?: boolean };

type Ticket = { id: string; email: string; details: string; orderId: string | null; cancelStatus: string; addressStatus: string; editStatus: string };

async function ticketByToken(db: PrismaClient, shop: string, token: string) {
  if (!/^[a-f0-9]{48}$/.test(token)) return null;
  return db.helpDeskTicket.findFirst({
    where: { shop, accessToken: token },
    select: { id: true, email: true, details: true, orderId: true, cancelStatus: true, addressStatus: true, editStatus: true },
  }) as Promise<Ticket | null>;
}
const detailsOf = (ticket: Ticket): Record<string, string> => { try { return JSON.parse(ticket.details || "{}") as Record<string, string>; } catch { return {}; } };

// Whether the ticket's order can still change, and why not.
async function orderState(db: PrismaClient, admin: AdminClient, shop: string, ticket: Ticket): Promise<{ order: OrderDetails | null; reason: string }> {
  const details = detailsOf(ticket);
  if (!details.orderNumber && !ticket.orderId) return { order: null, reason: "This request isn't about an order." };
  const order = await findOrder(admin, details.orderNumber, ticket.orderId ?? "");
  if (order === undefined) return { order: null, reason: "We couldn't reach our store system just now. Please try again in a moment." };
  if (!order) return { order: null, reason: "We couldn't find this order. Our team will check it for you." };
  const blocked = (await warehouseChecks(db, shop, order, ticket.email)).find((check) => !check.ok && !check.warning);
  if (!blocked) return { order, reason: "" };
  const reason = blocked.id === "cancelled" ? `Order ${order.name} is already cancelled.`
    : blocked.id === "verified" ? `Order ${order.name} was placed with a different email, so our team needs to make this change for you.`
      : `Order ${order.name} is already being packed or has shipped, so it can't be changed here. Our team can still help.`;
  return { order: blocked.id === "verified" ? null : order, reason };
}

// The line the assistant adds under its reply for the chat's self-service
// buttons (rendered by the request page), only while the order can still change.
export const ORDER_ACTIONS_MARK = "[order-actions]";
// Asking to change or cancel an order, its address or its items.
const ORDER_CHANGE = /\b(cancel|change|update|edit|modify|swap|switch|remove|fix|correct)\w*\b[^.?!]{0,60}\b(order|address|item|items|colou?r|size|quantity|qty|product)\b|\b(wrong|new|different|incorrect) (shipping )?address\b|\baddress (change|galat|badal)|\border cancel|\bcancel (karo|kar do|kardo|karna)\b|\b(colou?r|size) (change|badal)/i;
export const asksOrderChange = (text: string) => ORDER_CHANGE.test(text);

// Whether the ticket's order can still be changed by the customer here.
export async function canSelfServe(db: PrismaClient, admin: AdminClient, shop: string, ticketId: string) {
  const ticket = await db.helpDeskTicket.findFirst({ where: { id: ticketId, shop }, select: { id: true, email: true, details: true, orderId: true, cancelStatus: true, addressStatus: true, editStatus: true } });
  if (!ticket) return false;
  const { order, reason } = await orderState(db, admin, shop, ticket).catch(() => ({ order: null, reason: "error" }));
  return Boolean(order && !reason);
}

// What the customer can change on their order here, for the chat's buttons and forms.
export async function selfServiceOptions(db: PrismaClient, admin: AdminClient | undefined, shop: string, token: string): Promise<SelfServiceOptions> {
  const ticket = await ticketByToken(db, shop, token);
  if (!ticket || !admin) return { available: false, reason: "This request could not be found.", order: null };
  const { order, reason } = await orderState(db, admin, shop, ticket);
  if (!order || reason) return { available: false, reason, order: null };
  const items = await Promise.all(order.items.filter((item) => item.unfulfilled > 0 && item.lineItemId).map(async (item) => {
    const variants = item.productId ? (await productVariants(admin, item.productId)) ?? [] : [];
    return {
      lineItemId: item.lineItemId, title: item.title, variant: item.variant, quantity: item.unfulfilled, image: item.image,
      variants: variants.filter((variant) => variant.id).map(({ id, title, price, available }) => ({ id, title, price, available })),
    };
  }));
  return {
    available: true, reason: "",
    order: { name: order.name, total: order.total, address: order.shippingAddress, addressText: order.shippingAddress ? addressLines(order.shippingAddress).join(", ") : "", items },
  };
}

// The request couldn't be done here: it stays on the ticket for the team, who are told.
async function toTeam(db: PrismaClient, shop: string, ticketId: string, what: string, why: string, admin?: AdminClient): Promise<SelfServiceResult> {
  await db.helpDeskMessage.create({ data: { ticketId, kind: "note", author: "Help Desk", body: `The customer tried to ${what} in the chat, but it couldn't be done automatically: ${why} The request is waiting for you.` } });
  await db.helpDeskTicket.updateMany({ where: { id: ticketId, shop }, data: { unread: true, lastActivityAt: new Date() } });
  queueEmail(db, { shop, ticketId, kind: "customer-reply" }, admin);
  return { ok: false, team: true, message: `${why} We've passed your request to our team, and they'll take care of it here.` };
}

// A new shipping address, applied in Shopify (and ShipStation) at once.
export async function selfChangeAddress(db: PrismaClient, admin: AdminClient | undefined, shop: string, token: string, address: ShippingAddress): Promise<SelfServiceResult> {
  const ticket = await ticketByToken(db, shop, token);
  if (!ticket || !admin) return { ok: false, message: "This request could not be found." };
  const invalid = addressErrors(address);
  if (Object.keys(invalid).length) return { ok: false, message: "Check the address.", errors: invalid };
  const { order, reason } = await orderState(db, admin, shop, ticket);
  if (!order || reason) return { ok: false, message: reason };
  // On the ticket as the form records an address change, so the team can take over if needed.
  const values: Record<string, string> = { ...detailsOf(ticket), orderNumber: detailsOf(ticket).orderNumber || order.name.replace(/^#/, "") };
  const fields: Record<(typeof ADDRESS_FIELDS)[number], string> = {
    shipName: address.name, shipAddress1: address.address1, shipAddress2: address.address2, shipCity: address.city,
    shipProvince: address.province, shipZip: address.zip, shipCountry: address.country, shipPhone: address.phone,
  };
  await db.helpDeskTicket.update({ where: { id: ticket.id }, data: { details: JSON.stringify({ ...values, ...fields }), addressStatus: "Pending" } });
  const result = await updateAddressInShopify(db, admin, shop, ticket.id, { address, note: "Changed by the customer in the chat.", author: SELF_SERVICE_AUTHOR, confirmed: false });
  if (Object.keys(result.errors).length) {
    const why = result.errors.form ?? Object.values(result.errors)[0];
    if (!result.errors.form) return { ok: false, message: "Check the address.", errors: result.errors };
    return toTeam(db, shop, ticket.id, "change the shipping address", why, admin);
  }
  return { ok: true, message: `Done! Order ${order.name} will now ship to ${addressLines(address).join(", ")}. We've emailed you a confirmation.` };
}

// Cancels the whole order in Shopify, refunded to the original payment method.
export async function selfCancelOrder(db: PrismaClient, admin: AdminClient | undefined, shop: string, token: string, reason: string): Promise<SelfServiceResult> {
  const ticket = await ticketByToken(db, shop, token);
  if (!ticket || !admin) return { ok: false, message: "This request could not be found." };
  const state = await orderState(db, admin, shop, ticket);
  if (!state.order || state.reason) return { ok: false, message: state.reason };
  const values = detailsOf(ticket);
  await db.helpDeskTicket.update({
    where: { id: ticket.id },
    data: { details: JSON.stringify({ ...values, orderNumber: values.orderNumber || state.order.name.replace(/^#/, ""), cancelScope: cancelScopes[0], cancelReason: reason.trim().slice(0, 200) || "Cancelled by the customer in the chat" }), cancelStatus: "Pending" },
  });
  const result = await cancelOrderInShopify(db, admin, shop, ticket.id, { note: "Cancelled by the customer in the chat.", author: SELF_SERVICE_AUTHOR, refund: true, restock: true, notifyCustomer: true });
  if (Object.keys(result.errors).length) return toTeam(db, shop, ticket.id, "cancel the order", result.errors.form ?? Object.values(result.errors)[0], admin);
  return { ok: true, message: `Done! Order ${state.order.name} is cancelled. Your refund goes back to your original payment method; it can take 5-10 business days to show.` };
}

// The order's items, as the customer wants them: a new quantity for each line
// (0 removes it), or another variant (colour, size) of it.
export type SelfEdit = { lines: { lineItemId: string; quantity: number; variantId?: string }[] };
function editOps(edit: SelfEdit, items: SelfServiceItem[]): EditOps | null {
  const lines: EditOps["lines"] = [];
  const adds: EditOps["adds"] = [];
  for (const change of edit.lines.slice(0, 30)) {
    const item = items.find((entry) => entry.lineItemId === change.lineItemId);
    if (!item) continue;
    const quantity = Math.min(Math.max(Math.trunc(Number(change.quantity)) || 0, 0), item.quantity);
    const swap = change.variantId && item.variants.some((variant) => variant.id === change.variantId && variant.available) ? change.variantId : "";
    // Another variant: this line's units come off, the same number of the new one go on.
    if (swap && quantity > 0) { lines.push({ lineItemId: item.lineItemId, quantity: 0 }); adds.push({ variantId: swap, quantity }); }
    else if (quantity !== item.quantity) lines.push({ lineItemId: item.lineItemId, quantity });
  }
  return cleanOps({ lines, adds });
}
const describeEdit = (edit: SelfEdit, items: SelfServiceItem[]) => edit.lines.map((change) => {
  const item = items.find((entry) => entry.lineItemId === change.lineItemId);
  if (!item) return "";
  const variant = item.variants.find((entry) => entry.id === change.variantId);
  if (variant && change.quantity > 0) return `${item.title}: change to ${variant.title}`;
  if (change.quantity === 0) return `${item.title}: remove`;
  return change.quantity !== item.quantity ? `${item.title}: quantity ${item.quantity} to ${change.quantity}` : "";
}).filter(Boolean);

// preview: only work out the new total (nothing changes); otherwise update the order.
export async function selfEditOrder(db: PrismaClient, admin: AdminClient | undefined, shop: string, token: string, edit: SelfEdit, preview: boolean): Promise<SelfServiceResult> {
  const ticket = await ticketByToken(db, shop, token);
  if (!ticket || !admin) return { ok: false, message: "This request could not be found." };
  const options = await selfServiceOptions(db, admin, shop, token);
  if (!options.available || !options.order) return { ok: false, message: options.reason };
  const ops = editOps(edit, options.order.items);
  const changes = describeEdit(edit, options.order.items);
  if (!ops || (!ops.lines.length && !ops.adds.length)) return { ok: false, message: "Change a quantity or pick another option first." };
  if (ops.lines.length && ops.lines.every((line) => line.quantity === 0) && !ops.adds.length && ops.lines.length === options.order.items.length) {
    return { ok: false, message: "To remove everything, cancel the order instead." };
  }
  const values = detailsOf(ticket);
  if (ticket.editStatus !== "Pending") {
    // On the ticket as the form records an order edit, so the team can take over if needed.
    const request = { lines: edit.lines.map((change) => {
      const item = options.order!.items.find((entry) => entry.lineItemId === change.lineItemId);
      const variant = item?.variants.find((entry) => entry.id === change.variantId);
      return { id: change.lineItemId, title: item?.title ?? "Item", action: variant ? editActions[2] : change.quantity === 0 ? editActions[0] : editActions[1], quantity: change.quantity, variant: variant?.title ?? "" };
    }), adds: [] };
    await db.helpDeskTicket.update({ where: { id: ticket.id }, data: { details: JSON.stringify({ ...values, editRequest: JSON.stringify(request), details: changes.join("\n") }), editStatus: "Pending" } });
  }
  const totals = await previewOrderEdit(db, admin, shop, ticket.id, ops);
  if (Object.keys(totals.errors).length || !totals.totals) {
    return preview ? { ok: false, message: totals.errors.form ?? "We couldn't work out the new total. Please try again." }
      : toTeam(db, shop, ticket.id, "change the order's items", totals.errors.form ?? "Shopify couldn't work out the new total.", admin);
  }
  if (preview) return { ok: true, message: "", totals: totals.totals };
  const result = await applyOrderEdit(db, admin, shop, ticket.id, { ops, note: "Changed by the customer in the chat.", author: SELF_SERVICE_AUTHOR, notifyCustomer: true, summary: changes.join("; ") });
  if (Object.keys(result.errors).length) return toTeam(db, shop, ticket.id, "change the order's items", result.errors.form ?? Object.values(result.errors)[0], admin);
  const outstanding = Number(totals.totals.outstanding.amount);
  // Less to pay: Shopify doesn't refund an edit by itself, so the team is told to.
  if (outstanding < 0) {
    await db.helpDeskMessage.create({ data: { ticketId: ticket.id, kind: "note", author: "Help Desk", body: `The customer changed ${options.order.name} in the chat and is owed ${Math.abs(outstanding).toFixed(2)} ${totals.totals.outstanding.currencyCode}. Refund it in Shopify.` } });
    queueEmail(db, { shop, ticketId: ticket.id, kind: "customer-reply" }, admin);
  }
  const money = `${Math.abs(outstanding).toFixed(2)} ${totals.totals.outstanding.currencyCode}`;
  return {
    ok: true,
    message: `Done! Order ${options.order.name} is updated: ${changes.join("; ")}.${outstanding > 0 ? ` There's ${money} more to pay: we've emailed you a secure link to pay it.` : outstanding < 0 ? ` We'll refund the difference of ${money} to your original payment method.` : ""}`,
  };
}
