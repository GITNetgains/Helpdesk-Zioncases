import type { PrismaClient } from "@prisma/client";
import { ApiVersion } from "@shopify/shopify-app-react-router/server";
import { addressBlockers, addressChangeChecks, addressCheckOrder, addressLines, addressProblems, MAX_MESSAGE_LENGTH, sameAddress, shipStationCheck, type AddressStatus, type ShippingAddress } from "./help-desk";
import { updateTickets } from "./help-desk.server";
import { findOrderPatiently } from "./help-desk-orders.server";
import { queueEmail } from "./help-desk-outbox.server";
import { shipStationAccount, shipStationStatus, updateShipStationAddress } from "./help-desk-shipstation.server";

// Shipping address change requests. The customer sends the new address from
// the storefront form (the ticket starts Pending). Staff check it against the
// rules in addressChangeChecks (help-desk.ts), may correct it, and update the
// order's shipping address in Shopify (and in ShipStation, once no label has
// been bought there), or reject the request with a reason.
// Each decision is logged, shown on the customer's request page and emailed.

type AdminClient = { graphql: (query: string, options?: { variables?: Record<string, unknown>; apiVersion?: ApiVersion }) => Promise<Response> };
// warning: the address changed in Shopify, but staff still have something to do.
export type AddressResult = { errors: Record<string, string>; addressStatus?: AddressStatus; warning?: string };

// From API version 2026-10, changing an unfulfilled order's shipping address
// with orderUpdate recalculates its taxes for the new destination (Shopify
// deprecated the old behaviour, which kept the original tax lines). The change
// can leave a paid order with a balance: the customer owes more, or is owed a
// refund. The balance is read before and after so staff are told what to do.
const ADDRESS_API_VERSION = ApiVersion.October26;
const MONEY = "shopMoney { amount currencyCode }";
const BALANCE_FIELDS = `totalTaxSet { ${MONEY} } totalOutstandingSet { ${MONEY} }`;
const BALANCE_QUERY = `#graphql
  query HelpDeskOrderBalance($id: ID!) {
    order(id: $id) { id ${BALANCE_FIELDS} }
  }
`;
const UPDATE_MUTATION = `#graphql
  mutation HelpDeskUpdateAddress($input: OrderInput!) {
    orderUpdate(input: $input) {
      order { id ${BALANCE_FIELDS} }
      userErrors { field message }
    }
  }
`;
type Money = { amount: string; currencyCode: string };
type Balance = { tax: Money; outstanding: Money };
const readBalance = (order: unknown): Balance | null => {
  const node = order as { totalTaxSet?: { shopMoney?: Money } | null; totalOutstandingSet?: { shopMoney?: Money } | null } | null | undefined;
  const tax = node?.totalTaxSet?.shopMoney;
  const outstanding = node?.totalOutstandingSet?.shopMoney;
  return tax && outstanding ? { tax, outstanding } : null;
};
const formatMoney = (amount: number, currency: string) => new Intl.NumberFormat("en", { style: "currency", currency: currency || "USD" }).format(amount);

// What staff must do after Shopify recalculated the taxes, or "" when nothing changed.
export function balanceWarning(before: Balance | null, after: Balance | null): string {
  if (!before || !after) return "";
  const taxBefore = Number(before.tax.amount);
  const taxAfter = Number(after.tax.amount);
  const owedBefore = Number(before.outstanding.amount);
  const owedAfter = Number(after.outstanding.amount);
  const currency = after.outstanding.currencyCode;
  const taxChanged = Math.abs(taxAfter - taxBefore) >= 0.005;
  const balanceChanged = Math.abs(owedAfter - owedBefore) >= 0.005;
  if (!taxChanged && !balanceChanged) return "";
  const tax = taxChanged ? `Shopify recalculated the taxes for the new address: ${formatMoney(taxBefore, before.tax.currencyCode)} → ${formatMoney(taxAfter, after.tax.currencyCode)}.` : "";
  const balance = owedAfter > 0.005
    ? ` The customer now owes ${formatMoney(owedAfter, currency)}. Send an invoice or mark it as paid from the order in Shopify.`
    : owedAfter < -0.005
      ? ` The customer is owed ${formatMoney(-owedAfter, currency)}. Refund the difference from the order in Shopify.`
      : "";
  return `${tax}${balance}`.trim();
}
const NO_ACCESS = "The app isn't allowed to edit orders yet. Open the app again and approve the updated permissions.";
const DECIDED = "This request has already been decided. Reload the page to see where it stands.";

const clean = (address: ShippingAddress): ShippingAddress => ({
  name: address.name.trim().slice(0, 120), address1: address.address1.trim().slice(0, 200), address2: address.address2.trim().slice(0, 200),
  city: address.city.trim().slice(0, 100), province: address.province.trim().toUpperCase().slice(0, 10), zip: address.zip.trim().toUpperCase().slice(0, 20),
  country: address.country.trim().toUpperCase(), phone: address.phone.trim().slice(0, 40),
});

// What's wrong with an address before it's sent to Shopify (help-desk.ts).
export const addressErrors = (address: ShippingAddress): Record<string, string> => addressProblems(address);

// Marks the decision on the ticket (only from a status it allows), logs it,
// resolves the ticket and emails the customer.
async function decide(
  db: PrismaClient, shop: string, id: string, next: AddressStatus, from: AddressStatus[],
  input: { note: string; author: string; event: string; applied?: ShippingAddress }, admin?: AdminClient,
): Promise<AddressResult> {
  const now = new Date();
  const { count } = await db.helpDeskTicket.updateMany({
    where: { id, shop, addressStatus: { in: from } },
    data: {
      addressStatus: next, addressNote: input.note, addressDecidedBy: input.author, addressDecidedAt: now, lastActivityAt: now,
      ...(input.applied ? { addressApplied: JSON.stringify(input.applied) } : {}),
    },
  });
  if (!count) return { errors: { form: DECIDED } };
  const ticket = await db.helpDeskTicket.findUniqueOrThrow({ where: { id }, select: { resolutionType: true } });
  await db.helpDeskMessage.create({ data: { ticketId: id, kind: "event", author: input.author, body: input.event } });
  await updateTickets(db, shop, [id], {
    status: "Resolved", ...(ticket.resolutionType ? {} : { resolutionType: next === "Updated" ? "Order updated" : "Request declined" }),
  }, input.author);
  queueEmail(db, { shop, ticketId: id, kind: "address" }, admin);
  return { errors: {}, addressStatus: next };
}

// Rejects the request; the customer is told why.
export async function rejectAddressChange(db: PrismaClient, shop: string, id: string, input: { note: string; author: string }, admin?: AdminClient): Promise<AddressResult> {
  const note = input.note.trim();
  if (!note) return { errors: { note: "Tell the customer why the address can't be changed." } };
  if (note.length > MAX_MESSAGE_LENGTH) return { errors: { note: `Use no more than ${MAX_MESSAGE_LENGTH.toLocaleString("en")} characters.` } };
  const author = input.author.trim().slice(0, 80) || "Staff";
  return decide(db, shop, id, "Rejected", ["Pending"], { note, author, event: "Address change rejected" }, admin);
}

// Sets the order's shipping address in Shopify to the requested one (as staff
// may have corrected it), once the order passes every check. confirmed: staff
// confirmed the change with the order's customer when the emails differ.
export async function updateAddressInShopify(
  db: PrismaClient, admin: AdminClient, shop: string, id: string,
  input: { address: ShippingAddress; note: string; author: string; confirmed: boolean },
  delays = [800, 1200, 2000],
): Promise<AddressResult> {
  const ticket = await db.helpDeskTicket.findFirst({ where: { id, shop }, select: { email: true, details: true, orderId: true, addressStatus: true } });
  if (!ticket) return { errors: { form: "This ticket no longer exists." } };
  if (!["Pending", "Rejected"].includes(ticket.addressStatus)) return { errors: { form: ticket.addressStatus ? DECIDED : "This ticket isn't an address change request." } };
  const address = clean(input.address);
  const invalid = addressErrors(address);
  if (Object.keys(invalid).length) return { errors: invalid };
  const note = input.note.trim();
  if (note.length > MAX_MESSAGE_LENGTH) return { errors: { note: `Use no more than ${MAX_MESSAGE_LENGTH.toLocaleString("en")} characters.` } };
  let details: Record<string, string> = {};
  try { details = JSON.parse(ticket.details) as Record<string, string>; } catch { /* no details */ }

  // The checks run on the order as Shopify has it right now.
  const order = await findOrderPatiently(admin, details.orderNumber, ticket.orderId, delays);
  if (order === undefined) return { errors: { form: "Shopify couldn't be reached. Please try again." } };
  // ShipStation is asked afresh: a label may have been bought since the ticket opened.
  const account = shipStationAccount(await db.helpDeskSettings.findUnique({ where: { shop } }));
  const shipStation = order && account ? await shipStationStatus(account, order) : null;
  const labelCheck = order ? shipStationCheck(account ? shipStation : { state: "off" }) : null;
  const checks = [...addressChangeChecks(order && addressCheckOrder(order, ticket.email), address.country), ...(labelCheck ? [labelCheck] : [])];
  const blocked = addressBlockers(checks);
  if (blocked.length) return { errors: { form: `${blocked[0].label}: no. ${blocked[0].detail}` } };
  if (order?.shippingAddress && sameAddress(address, order.shippingAddress)) return { errors: { form: `${order.name} already ships to this address. Nothing to change.` } };
  if (!checks.find((check) => check.id === "verified")?.ok && !input.confirmed) {
    return { errors: { form: "This order was placed with a different email. Confirm the change with the order's customer, then tick the box to update it." } };
  }

  const [firstName, ...rest] = address.name.split(/\s+/);
  const orderGid = `gid://shopify/Order/${order!.id}`;
  // The balance before the change; if it can't be read the update still goes ahead.
  let before: Balance | null = null;
  try {
    const json = await (await admin.graphql(BALANCE_QUERY, { variables: { id: orderGid }, apiVersion: ADDRESS_API_VERSION })).json();
    before = readBalance(json.data?.order);
  } catch { /* checked after the update instead */ }
  let after: Balance | null = null;
  try {
    const response = await admin.graphql(UPDATE_MUTATION, {
      apiVersion: ADDRESS_API_VERSION,
      variables: {
        input: {
          id: orderGid,
          shippingAddress: {
            firstName, lastName: rest.join(" ") || firstName, address1: address.address1, address2: address.address2 || null, city: address.city,
            provinceCode: address.province || null, zip: address.zip, countryCode: address.country, phone: address.phone || null,
          },
        },
      },
    });
    const json = await response.json();
    const result = json.data?.orderUpdate as { order: { id: string } | null; userErrors: { field: string[] | null; message: string }[] } | undefined;
    if (!result) {
      console.error("Help Desk could not update a shipping address in Shopify:", JSON.stringify(json.errors ?? json));
      return { errors: { form: /access|denied|scope/i.test(JSON.stringify(json.errors ?? "")) ? NO_ACCESS : "Shopify couldn't update the address. Please try again." } };
    }
    if (result.userErrors.length) return { errors: { form: `Shopify didn't accept this address: ${result.userErrors.map((error) => error.message).join(" ")}` } };
    after = readBalance(result.order);
  } catch (error) {
    const text = `${error instanceof Error ? error.message : ""} ${JSON.stringify((error as { body?: unknown })?.body ?? "")}`;
    console.error("Help Desk could not update a shipping address in Shopify:", text);
    return { errors: { form: /access|denied|scope|write_orders/i.test(text) ? NO_ACCESS : "Shopify couldn't update the address. Please try again." } };
  }
  const author = input.author.trim().slice(0, 80) || "Staff";
  const previous = order!.shippingAddress ? addressLines(order!.shippingAddress).join(", ") : "none";
  // ShipStation may not pick up an address changed in Shopify, so it's set there too.
  let warning = "";
  let synced = "";
  if (account && shipStation?.state === "found") {
    try {
      const changed = await updateShipStationAddress(account, order!, address);
      synced = changed ? " and in ShipStation" : "";
      if (!changed) warning = "The ShipStation order isn't waiting for a label, so its address wasn't changed. Check it in ShipStation.";
    } catch (error) {
      console.error("Help Desk could not update a shipping address in ShipStation:", error instanceof Error ? error.message : error);
      warning = "Updated in Shopify, but ShipStation couldn't be updated. Change the address in ShipStation by hand before buying the label.";
    }
  }
  const result = await decide(db, shop, id, "Updated", ["Pending", "Rejected"], {
    note, author, applied: address, event: `Shipping address of ${order!.name} updated in Shopify${synced} to ${addressLines(address).join(", ")} (was ${previous})`,
  }, admin);
  const taxes = balanceWarning(before, after);
  if (taxes && result.addressStatus) await db.helpDeskMessage.create({ data: { ticketId: id, kind: "note", author: "Help Desk", body: taxes } });
  if (warning && result.addressStatus) await db.helpDeskMessage.create({ data: { ticketId: id, kind: "note", author: "Help Desk", body: warning } });
  const warnings = [warning, taxes].filter(Boolean).join(" ");
  return warnings && result.addressStatus ? { ...result, warning: warnings } : result;
}
