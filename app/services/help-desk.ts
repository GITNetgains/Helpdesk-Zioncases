// topics[5] covers product questions, how-tos, the website and anything else:
// a question with an optional order number and photos.
export const topics = ["Shipping Inquiry", "Wholesale Inquiry", "Affiliate Inquiry", "Order Inquiry", "Returns & Exchanges", "General Inquiry"] as const;
export const orderTypes = ["Update order", "Product Issues", "Wrong Product Received", "Where is my order?"];
export const updates = ["Change Product or Quantity", "Update Shipping Details", "Cancel Order"];
// Why the customer wants to cancel the whole order. "Other" asks them to explain.
export const cancelReasons = [
  "Ordered by mistake", "Ordered the wrong item, size or color", "Found a better price", "Delivery will take too long",
  "Duplicate order", "Changed my mind", "Payment or billing issue", "Other",
];
// Where a cancellation request stands, for the customer and the team.
// Pending: waiting for a decision; Approved: the team agreed and will cancel
// it; Rejected: it can't be cancelled; Cancelled: the order is cancelled in Shopify.
export const cancelStatuses = ["Pending", "Approved", "Rejected", "Cancelled"] as const;
export type CancelStatus = typeof cancelStatuses[number];

// ---------- Shipping address changes ----------

// Where an address change request stands. Updated: the order's shipping
// address was changed in Shopify; Rejected: it couldn't be changed.
export const addressStatuses = ["Pending", "Updated", "Rejected"] as const;
export type AddressStatus = typeof addressStatuses[number];
// The new address the customer asks for, as form fields.
export const ADDRESS_FIELDS = ["shipName", "shipAddress1", "shipAddress2", "shipCity", "shipProvince", "shipZip", "shipCountry", "shipPhone"] as const;
export type ShippingAddress = { name: string; address1: string; address2: string; city: string; province: string; zip: string; country: string; phone: string };
export const addressFromValues = (values: Record<string, string>): ShippingAddress => ({
  name: values.shipName || "", address1: values.shipAddress1 || "", address2: values.shipAddress2 || "", city: values.shipCity || "",
  province: values.shipProvince || "", zip: values.shipZip || "", country: values.shipCountry || "", phone: values.shipPhone || "",
});
// One line per part, as it's written on a parcel.
export const addressLines = (address: Partial<ShippingAddress>) => [
  address.name, address.address1, address.address2, [address.city, address.province, address.zip].filter(Boolean).join(", "),
  address.country ? countryName(address.country) : "", address.phone,
].filter((line): line is string => Boolean(line?.trim()));

// Countries whose addresses need a state or province, with Shopify's codes for them.
export const PROVINCES: Record<string, [string, string][]> = {
  US: Object.entries({
    AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado", CT: "Connecticut", DE: "Delaware", DC: "District of Columbia",
    FL: "Florida", GA: "Georgia", HI: "Hawaii", ID: "Idaho", IL: "Illinois", IN: "Indiana", IA: "Iowa", KS: "Kansas", KY: "Kentucky", LA: "Louisiana", ME: "Maine",
    MD: "Maryland", MA: "Massachusetts", MI: "Michigan", MN: "Minnesota", MS: "Mississippi", MO: "Missouri", MT: "Montana", NE: "Nebraska", NV: "Nevada",
    NH: "New Hampshire", NJ: "New Jersey", NM: "New Mexico", NY: "New York", NC: "North Carolina", ND: "North Dakota", OH: "Ohio", OK: "Oklahoma", OR: "Oregon",
    PA: "Pennsylvania", RI: "Rhode Island", SC: "South Carolina", SD: "South Dakota", TN: "Tennessee", TX: "Texas", UT: "Utah", VT: "Vermont", VA: "Virginia",
    WA: "Washington", WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming", PR: "Puerto Rico", GU: "Guam", VI: "U.S. Virgin Islands", AS: "American Samoa",
    MP: "Northern Mariana Islands", AA: "Armed Forces Americas", AE: "Armed Forces Europe", AP: "Armed Forces Pacific",
  }),
  CA: Object.entries({
    AB: "Alberta", BC: "British Columbia", MB: "Manitoba", NB: "New Brunswick", NL: "Newfoundland and Labrador", NS: "Nova Scotia", NT: "Northwest Territories",
    NU: "Nunavut", ON: "Ontario", PE: "Prince Edward Island", QC: "Quebec", SK: "Saskatchewan", YT: "Yukon",
  }),
  AU: Object.entries({ ACT: "Australian Capital Territory", NSW: "New South Wales", NT: "Northern Territory", QLD: "Queensland", SA: "South Australia", TAS: "Tasmania", VIC: "Victoria", WA: "Western Australia" }),
};
// Postal code formats Shopify checks, with an example for the error message.
const POSTAL: Record<string, [RegExp, string]> = {
  US: [/^\d{5}(-\d{4})?$/, "12345 or 12345-6789"], CA: [/^[A-Z]\d[A-Z] ?\d[A-Z]\d$/i, "A1A 1A1"], AU: [/^\d{4}$/, "2000"],
  GB: [/^[A-Z]{1,2}\d[A-Z\d]? ?\d[A-Z]{2}$/i, "SW1A 1AA"], IN: [/^\d{6}$/, "110001"], DE: [/^\d{5}$/, "10115"], FR: [/^\d{5}$/, "75001"],
};

// What's wrong with a new shipping address: required parts, the state for
// countries that have them, the postal code's format and a usable phone number.
// Keys are the address's own (name, address1...).
export function addressProblems(address: ShippingAddress) {
  const errors: Partial<Record<keyof ShippingAddress, string>> = {};
  if (!address.name.trim()) errors.name = "Enter the recipient's name.";
  if (!address.address1.trim()) errors.address1 = "Enter the street address.";
  if (!address.city.trim()) errors.city = "Enter the city.";
  if (!countries.some((country) => country.code === address.country)) errors.country = "Select the country.";
  const provinces = PROVINCES[address.country];
  if (provinces && !provinces.some(([code]) => code === address.province.trim().toUpperCase())) errors.province = `Select the ${address.country === "CA" ? "province" : "state"}.`;
  const postal = POSTAL[address.country];
  if (!address.zip.trim()) errors.zip = "Enter the ZIP or postal code.";
  else if (postal && !postal[0].test(address.zip.trim())) errors.zip = `Enter a valid postal code, like ${postal[1]}.`;
  if (address.phone.trim() && !/^\+?[\d\s().-]{7,20}$/.test(address.phone.trim())) errors.phone = "Enter a valid phone number, or leave it empty.";
  return errors;
}

// The same place, however it was typed (case, spaces and punctuation aside).
export function sameAddress(a: Partial<ShippingAddress>, b: Partial<ShippingAddress>) {
  const key = (address: Partial<ShippingAddress>) => [address.address1, address.address2, address.city, address.zip, address.country]
    .map((part) => (part || "").toLowerCase().replace(/[^a-z0-9]/g, "")).join("|");
  return key(a) === key(b);
}

// Fulfillment statuses (Shopify's OrderDisplayFulfillmentStatus) where nothing
// has started yet, so the parcel can still go somewhere else.
const NOT_STARTED = ["UNFULFILLED", "ON_HOLD", "SCHEDULED", "OPEN", "REQUEST_DECLINED"];
export type AddressCheckOrder = {
  cancelled: boolean; fulfillmentStatus: string; shipments: number; requiresShipping: boolean; hasShippingAddress: boolean; country: string; verified: boolean;
};
// warning: shown, but staff may go ahead anyway.
export type AddressCheck = { id: string; label: string; ok: boolean; detail: string; warning?: boolean };

// When a shipping address can be changed. Every check must pass, except
// "verified", which staff may confirm with the customer themselves.
export function addressChangeChecks(order: AddressCheckOrder | null, newCountry: string): AddressCheck[] {
  if (!order) return [{ id: "found", label: "Order found in Shopify", ok: false, detail: "Check the order number with the customer." }];
  const notStarted = order.shipments === 0 && NOT_STARTED.includes(order.fulfillmentStatus);
  const sameCountry = !newCountry || !order.country || newCountry === order.country;
  return [
    { id: "found", label: "Order found in Shopify", ok: true, detail: "" },
    { id: "cancelled", label: "Order isn't cancelled", ok: !order.cancelled, detail: order.cancelled ? "A cancelled order won't be shipped." : "" },
    { id: "shipped", label: "Not shipped or being packed yet", ok: notStarted,
      detail: notStarted ? "" : "Fulfillment has started, so the parcel can't be redirected from here. The customer can ask the carrier to redirect it." },
    { id: "shipping", label: "Ships to an address", ok: order.requiresShipping && order.hasShippingAddress,
      detail: order.requiresShipping && order.hasShippingAddress ? "" : "This order is picked up or has nothing to ship." },
    { id: "country", label: "New address is in the same country", ok: sameCountry,
      detail: sameCountry ? "" : `Shipping, taxes and duties differ between countries (${countryName(order.country)} → ${countryName(newCountry)}). The customer can cancel and order again.` },
    { id: "verified", label: "Placed with the customer's email", ok: order.verified,
      detail: order.verified ? "" : "The order's email differs from this request. Confirm the change with the order's customer before updating it." },
  ];
}
// The checks' view of a Shopify order (OrderDetails in help-desk-orders.server.ts).
export const addressCheckOrder = (
  order: { cancelled: boolean; fulfillmentStatus: string; shipments: unknown[]; requiresShipping: boolean; shippingAddress: unknown; country: string; email: string },
  ticketEmail: string,
): AddressCheckOrder => ({
  cancelled: order.cancelled, fulfillmentStatus: order.fulfillmentStatus, shipments: order.shipments.length, requiresShipping: order.requiresShipping,
  hasShippingAddress: Boolean(order.shippingAddress), country: order.country,
  verified: Boolean(order.email) && order.email.trim().toLowerCase() === ticketEmail.trim().toLowerCase(),
});
// When the customer may ask to cancel: the order exists, isn't cancelled and
// isn't all shipped. Paid, unpaid, labelled, being packed or partly shipped
// orders can all be asked about: the team checks Shopify and ShipStation and
// decides. Asking never changes the order.
export function cancelChecks(order: AddressCheckOrder | null): AddressCheck[] {
  if (!order) return [{ id: "found", label: "Order found in Shopify", ok: false, detail: "Check the order number with the customer." }];
  const partial = order.fulfillmentStatus === "PARTIALLY_FULFILLED";
  const shipped = order.fulfillmentStatus === "FULFILLED" || (order.shipments > 0 && !partial);
  return [
    { id: "found", label: "Order found in Shopify", ok: true, detail: "" },
    { id: "cancelled", label: "Order isn't cancelled", ok: !order.cancelled, detail: order.cancelled ? "It's already cancelled." : "" },
    { id: "shipped", label: "Not everything has shipped", ok: !shipped, detail: shipped ? "It has shipped, so it can't be cancelled. The customer can return it instead." : "" },
    { id: "partial", label: "Nothing has shipped yet", ok: !partial, warning: true, detail: partial ? "Part of the order has shipped. Only the items not shipped yet can still be cancelled." : "" },
  ];
}

// What the customer asks to cancel: everything not shipped yet, or only the items they pick.
export const cancelScopes = ["Whole order", "Selected items"] as const;

// The order as Shopify has it now, for the team's review before cancelling
// (OrderDetails in help-desk-orders.server.ts).
export type CancelReviewOrder = {
  cancelled: boolean; fulfilled: "none" | "partial" | "full"; fulfillmentStatus: string;
  financialStatus: string; returnStatus: string; refunded: number; capturable: boolean; currency: string;
};
// What staff check before cancelling in Shopify: the payment, returns and
// shipping. Blocking checks (ok false, no warning) stop Shopify's
// cancellation; warnings are for staff to weigh (a refund or an authorization).
export function cancelReview(order: CancelReviewOrder): AddressCheck[] {
  const money = (amount: number) => new Intl.NumberFormat("en", { style: "currency", currency: order.currency || "USD" }).format(amount);
  const status = order.financialStatus;
  const readable = status.toLowerCase().replace(/_/g, " ");
  const payment: AddressCheck = status === "REFUNDED"
    ? { id: "payment", label: "Payment", ok: false, warning: true, detail: "Refunded in full, but the order isn't cancelled. Cancel it without a refund." }
    : status === "PARTIALLY_REFUNDED" || order.refunded > 0
    ? { id: "payment", label: "Payment", ok: false, warning: true, detail: `${money(order.refunded)} has already been refunded. Shopify refunds only what's left.` }
    : order.capturable || ["PENDING", "AUTHORIZED", "PARTIALLY_PAID", "EXPIRED"].includes(status)
    ? { id: "payment", label: "Payment", ok: false, warning: true, detail: `The payment is ${readable || "not captured"}. Check it in Shopify: cancelling voids what's only authorized, so there may be nothing to refund.` }
    : { id: "payment", label: "Payment", ok: true, detail: status === "PAID" ? "Paid" : readable ? `${readable[0].toUpperCase()}${readable.slice(1)}` : "" };
  const returning = order.returnStatus && order.returnStatus !== "NO_RETURN";
  const packing = ["IN_PROGRESS", "PENDING_FULFILLMENT"].includes(order.fulfillmentStatus);
  return [
    payment,
    { id: "return", label: "No return on the order", ok: !returning,
      detail: returning ? `Shopify shows a return (${order.returnStatus.toLowerCase().replace(/_/g, " ")}). Close it in Shopify before cancelling the order.` : "" },
    order.fulfilled === "full"
      ? { id: "shipped", label: "Nothing has shipped yet", ok: false, detail: "The order has already shipped, so it can't be cancelled. Reject the request and offer a return instead." }
      : order.fulfilled === "partial"
      ? { id: "shipped", label: "Nothing has shipped yet", ok: false, detail: "Part of the order has shipped, so Shopify can't cancel the whole order. Remove the items not shipped yet with Edit order in Shopify, or reject the request." }
      : packing
      ? { id: "shipped", label: "Nothing has shipped yet", ok: false, warning: true, detail: "The order is being fulfilled. Shopify won't cancel it while a fulfillment request is open: check with the warehouse and cancel that request first." }
      : { id: "shipped", label: "Nothing has shipped yet", ok: true, detail: "" },
  ];
}

// What the customer is told on the storefront when their order can't be
// changed, by the first failing check. Staff see the checks' own details.
export const CUSTOMER_BLOCKED: Record<"cancel" | "address" | "edit" | "lost", Record<string, string>> = {
  lost: {},
  cancel: {
    cancelled: "This order is already cancelled.",
    shipped: "This order has already shipped, so it can no longer be cancelled. Once it arrives, you can send it back: choose Returns, Exchanges & Refunds. If you need help with it, contact our support team.",
  },
  address: {
    cancelled: "This order is cancelled, so its address can't be changed.",
    shipped: "This order has already shipped or is being packed, so its address can no longer be changed. Please contact the carrier using your tracking number to redirect it.",
    shipping: "This order isn't delivered to an address (for example, it's a pickup order), so there's no address to change.",
    country: "We can only change the address to one in the same country as your order. To ship to another country, please cancel this order and place a new one.",
  },
  // Editing the items: only while the order is still at our warehouse, not dispatched
// (nor packed, nor labelled in ShipStation).
  edit: {
    cancelled: "This order is cancelled, so it can't be changed.",
    shipped: "This order has already been dispatched or is being packed at our warehouse, so it can no longer be changed. Once it arrives, you can choose Returns, Exchanges & Refunds.",
  },
};

// Where the order stands in ShipStation, where the warehouse buys its labels
// (help-desk-shipstation.server.ts). off: ShipStation isn't connected; error:
// it couldn't be asked; missing: the order isn't in ShipStation (yet).
export type ShipStationLabel = { trackingNumber: string; carrier: string; service: string; shipDate: string };
export type ShipStationStatus = { state: "off" } | { state: "error" } | { state: "missing" } | { state: "found"; orderStatuses: string[]; labels: ShipStationLabel[] };

// The ShipStation check before an address change or a cancellation: a label
// already bought must be voided there first, or the parcel still goes out.
// null: nothing to check.
export function shipStationCheck(status: ShipStationStatus | null | undefined, purpose: "address" | "cancel" = "address"): AddressCheck | null {
  if (!status) return null;
  const label = "No shipping label in ShipStation";
  const before = purpose === "cancel" ? "cancelling" : "updating";
  if (status.state === "off") return { id: "label", label, ok: false, warning: true, detail: "ShipStation isn't connected, so labels can't be checked. Check the order in ShipStation, or connect it in Settings › ShipStation." };
  if (status.state === "error") return { id: "label", label, ok: false, warning: true, detail: `ShipStation couldn't be reached. Check the order in ShipStation before ${before}, or reload to try again.` };
  if (status.state === "missing") return { id: "label", label, ok: true, detail: "The order isn't in ShipStation yet, so no label has been bought." };
  if (status.labels.length) {
    const [first] = status.labels;
    const which = `${status.labels.length === 1 ? "a label" : `${status.labels.length} labels`} (${[first.carrier, first.trackingNumber].filter(Boolean).join(" ")})`;
    return { id: "label", label, ok: false, detail: purpose === "cancel"
      ? `ShipStation has ${which} for this order, so the warehouse may already be packing it. Void the label in ShipStation and make sure the parcel isn't sent, then reload this page.`
      : `ShipStation has ${which} for the old address. Void it in ShipStation, then reload this page. Buy the new label after the address is updated.` };
  }
  if (status.orderStatuses.includes("shipped")) return { id: "label", label, ok: false, detail: `ShipStation shows the order as shipped. Check it there before ${before}.` };
  return { id: "label", label, ok: true, detail: "" };
}

// Blocking checks: everything except warnings and the email, which staff can confirm by hand.
export const addressBlockers = (checks: AddressCheck[]) => checks.filter((check) => !check.ok && !check.warning && check.id !== "verified");
// Delivery problems, the most common order question.
export const deliveryIssues = [
  "Order status inquiry", "Marked as delivered, not received", "Partial delivery received", "Expedited shipping request", "Delivered to an incorrect address",
  "Order not shipped yet", "Shipment delayed", "Delivery attempted or failed", "Package lost", "Signature required",
];
// Which part has the problem, so tickets can be counted per part (risers, lids, locks...).
export const productParts = ["Case or body", "Lid", "Risers", "Acrylic or guard", "Lock or latch", "Wheels or handle", "Foam or insert", "Bag strap or zipper", "Complimentary gift (sling bag)", "Accessory (labels, card holders)", "Other"];
// What the customer would like done about a damaged, defective or missing item. The team decides.
export const issueResolutions = ["Replacement", "Replacement part", "Refund", "Exchange", "Not sure"];

// A damaged or defective item goes back to the warehouse (the Process
// Guidelines on the form): within 6 months of purchase, unused and in its
// original packaging, for a refund or an exchange. The team approves it and
// sends the return label; the next step comes once the product is received
// and verified. Missing parts, wrong items and warranty claims aren't returns.
export const returnResolutions = ["Refund", "Exchange"];
export const RETURN_WINDOW_MONTHS = 6;
export const returnStatuses = ["Pending", "Label sent", "Received", "Rejected"] as const;
export type ReturnStatus = (typeof returnStatuses)[number];
// Editing an order (app/services/help-desk-edit.server.ts): what the customer
// wants done to each item, and where the request stands. The team updates the
// order in Shopify once the price difference is confirmed, or rejects it.
export const editActions = ["Remove", "Change quantity", "Change color or size"];
export const editStatuses = ["Pending", "Updated", "Rejected"] as const;
export type EditStatus = (typeof editStatuses)[number];
// The request as the team works from it: each order line and what to do, and products to add.
export type EditLine = { id: string; title: string; action: string; quantity: number | null; variant: string };
export type EditAdd = { id: string; title: string; quantity: number };
export type EditRequest = { lines: EditLine[]; adds: EditAdd[] };
export function parseEditRequest(value: string | undefined): EditRequest {
  try {
    const parsed = JSON.parse(value || "{}") as Partial<EditRequest>;
    return { lines: Array.isArray(parsed.lines) ? parsed.lines : [], adds: Array.isArray(parsed.adds) ? parsed.adds : [] };
  } catch { return { lines: [], adds: [] }; }
}
// A missing or lost part (the Procedure Guidelines on the form): the team
// checks the order (still in transit? in the original shipment?), confirms the
// replacement, then ships it and shares the tracking (help-desk-replacement.server.ts).
export const replacementStatuses = ["Pending", "Approved", "Shipped", "Rejected"] as const;
export type ReplacementStatus = (typeof replacementStatuses)[number];
export const isMissingClaim = (values: HelpDeskValues) => values.topic === topics[3] && values.orderType === orderTypes[1] && values.issue === issues[2];
// A warranty claim takes the same steps: the team checks the purchase date and
// coverage, approves a solution, then shares the next steps (and tracking, if any).
export const isWarrantyClaim = (values: HelpDeskValues, category: string) => values.topic === topics[3] && values.orderType === orderTypes[1] && values.issue === issues[0] && category === "Warranty";
export const warrantySolutions = ["Replacement", "Repair", "Store credit", "Other"];
// A lost package: the customer picks the missing products and whether they'd
// like them sent again or refunded; the team confirms and follows the same steps.
export const lostPreferences = ["Send the missing product", "Refund"];
export const isLostClaim = (values: HelpDeskValues) => values.topic === topics[3] && values.orderType === orderTypes[3] && values.delivery === deliveryIssues[8];
export const solutionsFor = (kind: string) => kind === "warranty" ? warrantySolutions : kind === "lost" ? lostPreferences : [];
// International shipping quotes (help-desk-quote.server.ts): the customer picks
// the products, the address and Regular or Expedited shipping; the team checks
// availability and carriers, then sends the estimated delivery, shipping cost
// and taxes (Quoted), or says it isn't available there (Unavailable).
export const shippingMethods = ["Regular", "Expedited"];
export const quoteStatuses = ["Pending", "Quoted", "Unavailable"] as const;
export type QuoteStatus = (typeof quoteStatuses)[number];
export const RETURN_CATEGORIES = ["Product Damage", "Manufacturing Defect", "Shipping Damage"];
export const isReturnClaim = (values: HelpDeskValues, category: string) =>
  values.topic === topics[3] && values.orderType === orderTypes[1] && values.issue === issues[0] && RETURN_CATEGORIES.includes(category);
// The last day a product can be returned: 6 months after it was bought (the order date).
export function returnDeadline(from: string | Date) {
  const date = new Date(from);
  date.setMonth(date.getMonth() + RETURN_WINDOW_MONTHS);
  return date;
}
// Why an order's products can't be returned, or null when they can.
export function returnBlocker(order: { placedAt: string; shipped: boolean; cancelled: boolean }, now = new Date()): string | null {
  if (order.cancelled) return "This order was cancelled, so there's nothing to return.";
  if (!order.shipped) return "This order hasn't shipped yet. If you no longer want it, you can ask to cancel it instead.";
  if (!Number.isNaN(Date.parse(order.placedAt)) && returnDeadline(order.placedAt) < now) {
    return `Returns are accepted within ${RETURN_WINDOW_MONTHS} months of purchase, and this order was placed on ${new Date(order.placedAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}. If it stopped working, please send a Warranty Claim instead.`;
  }
  return null;
}
// A warranty claim without an order we can find: where and when it was bought.
export const purchasePlaces = ["Zion Cases website", "Amazon", "A store or dealer", "Gift or other"];
export const issues = ["Defective product received", "Wrong product received", "Missing items", "Wrong item ordered"];
export type HelpDeskValues = Record<string, string>;
export type Attachment = { name: string; size: number; type: string };
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
// A video the customer adds to a reply, when staff allow it: one, up to 50 MB.
export const MAX_VIDEO_BYTES = 50 * 1024 * 1024;
// Any common phone or camera video. Browsers don't always know a file's type
// (an .mkv on Windows has none), so the extension counts too; the bytes decide (videoFormat).
export const VIDEO_EXTENSIONS = ["mp4", "m4v", "mov", "qt", "3gp", "3g2", "webm", "mkv", "avi", "wmv", "asf", "mpg", "mpeg", "m2v", "ts", "mts", "m2ts", "flv"];
export const VIDEO_FORMATS_LABEL = "MP4, MOV, AVI, MKV, WebM or another video";
export const looksLikeVideo = (file: { name: string; type: string }) =>
  file.type.startsWith("video/") || VIDEO_EXTENSIONS.includes(file.name.split(".").pop()?.toLowerCase() || "");
// Videos browsers play inline; others are downloaded to watch.
export const PLAYABLE_VIDEO = ["video/mp4", "video/webm", "video/quicktime"];

// A video's real format from its first bytes, or null when it isn't one we
// know. Stored as its type, so a renamed file can't pass as a video.
export function videoFormat(bytes: Uint8Array): string | null {
  const ascii = (start: number, end: number) => String.fromCharCode(...bytes.subarray(start, end));
  const starts = (...values: number[]) => values.every((value, index) => bytes[index] === value);
  // MP4, MOV, M4V and 3GP: an ISO media box ("ftyp", or an older first box).
  if (["ftyp", "moov", "mdat", "wide", "free", "skip", "pnot"].includes(ascii(4, 8))) {
    const brand = ascii(4, 8) === "ftyp" ? ascii(8, 12) : "qt  ";
    return brand === "qt  " ? "video/quicktime" : brand.startsWith("3g2") ? "video/3gpp2" : brand.startsWith("3gp") ? "video/3gpp" : brand === "M4V " ? "video/x-m4v" : "video/mp4";
  }
  // WebM and MKV: an EBML header naming its doc type.
  if (starts(0x1a, 0x45, 0xdf, 0xa3)) return ascii(0, 64).includes("webm") ? "video/webm" : "video/x-matroska";
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "AVI ") return "video/x-msvideo";
  if (starts(0x30, 0x26, 0xb2, 0x75, 0x8e, 0x66, 0xcf, 0x11)) return "video/x-ms-wmv";
  if (starts(0x00, 0x00, 0x01, 0xba) || starts(0x00, 0x00, 0x01, 0xb3)) return "video/mpeg";
  // MPEG transport streams (.ts, and camera .mts/.m2ts with a 4-byte prefix per packet).
  if ((bytes[0] === 0x47 && bytes[188] === 0x47 && bytes[376] === 0x47) || (bytes[4] === 0x47 && bytes[196] === 0x47 && bytes[388] === 0x47)) return "video/mp2t";
  if (ascii(0, 3) === "FLV") return "video/x-flv";
  return null;
}
export const MAX_IMAGES = 5;

// Photos are needed when something arrived broken, wrong or incomplete, not
// for returns the customer simply changed their mind about.
export function imagesRequired(values: HelpDeskValues) {
  return (values.topic === topics[4] && issues.slice(0, 3).includes(values.issue))
    || (values.topic === topics[3] && (values.orderType === orderTypes[2] || (values.orderType === orderTypes[1] && issues.slice(0, 3).includes(values.issue))));
}

// The store's own lists, from Settings › Form options (the app's until it saves its own).
export type FormLists = { cancelReasons: readonly string[]; cancelOther: string; purchasePlaces: readonly string[] };
const STARTER_LISTS: FormLists = { cancelReasons, cancelOther: "Other", purchasePlaces };

export function validateHelpDesk(values: HelpDeskValues, products: string[], files: Attachment[], receivedProducts: string[] = [], lists: FormLists = STARTER_LISTS) {
  const errors: Record<string, string> = {};
  const required = (key: string, label: string) => { if (!values[key]?.trim()) errors[key] = `${label} is required.`; };
  const choice = (key: string, options: readonly string[], label: string) => { if (!options.includes(values[key])) errors[key] = `Select ${label}.`; };
  required("name", "Name");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email?.trim() || "")) errors.email = "Enter a valid email address.";
  choice("topic", topics, "a topic");
  if (values.topic === topics[0]) {
    if (!products.length) errors.products = "Select at least one product.";
    required("country", "Country"); required("address", "Address");
  }
  if (values.topic === topics[1] || values.topic === topics[2]) {
    choice("existing", ["Yes", "No"], "Yes or No");
    if (values.existing === "Yes" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.registeredEmail?.trim() || "")) errors.registeredEmail = "Enter your registered email address.";
    required("query", "Query");
  }
  if (values.topic === topics[3]) {
    required("orderNumber", "Order number"); choice("orderType", orderTypes, "an order query type");
    if (values.orderType === orderTypes[0] && values.update === updates[0]) {
      // Editing the order: the items to change (or products to add), and the charges accepted.
      if (!products.length && !values.addedProducts?.trim()) errors.products = "Select the items you'd like to change, or add a product.";
      if (values.chargesAccepted !== "Yes") errors.chargesAccepted = "Please confirm that any price difference will be confirmed before your order is updated.";
    } else if (values.orderType === orderTypes[0] && values.update === updates[2]) {
      // Cancelling: a reason from the list, explained when it's "Other". The
      // whole order unless they pick items (none given: the whole order).
      choice("cancelReason", lists.cancelReasons, "a reason for cancelling");
      if (lists.cancelOther && values.cancelReason === lists.cancelOther) required("details", "Reason for cancelling");
      if (values.cancelScope && !(cancelScopes as readonly string[]).includes(values.cancelScope)) errors.cancelScope = "Choose what to cancel.";
      if (values.cancelScope === cancelScopes[1] && !products.length) errors.products = "Select the items to cancel.";
    } else if (values.orderType === orderTypes[0] && values.update === updates[1]) {
      // A new shipping address, part by part, checked the way Shopify will check it.
      const field = { name: "shipName", address1: "shipAddress1", address2: "shipAddress2", city: "shipCity", province: "shipProvince", zip: "shipZip", country: "shipCountry", phone: "shipPhone" } as const;
      for (const [key, error] of Object.entries(addressProblems(addressFromValues(values)))) errors[field[key as keyof typeof field]] = error;
    } else if (values.orderType === orderTypes[0]) {
      choice("update", updates, "an order update"); required("details", "Update details");
    } else if (values.orderType === orderTypes[1]) {
      choice("issue", issues.slice(0, 3), "a product issue"); required("details", "Issue details");
      if (values.resolution) choice("resolution", issueResolutions, "what you'd like us to do");
      if (values.part) choice("part", productParts, "which part has the problem");
      if (values.purchasedFrom) choice("purchasedFrom", lists.purchasePlaces, "where you bought it");
      if (values.purchaseDate && !/^\d{4}-(0[1-9]|1[0-2])$/.test(values.purchaseDate)) errors.purchaseDate = "Enter the month you bought it.";
    } else if (values.orderType === orderTypes[2]) {
      // What arrived: a product picked from the store, or described per product.
      if (!receivedProducts.length && !values.details?.trim()) errors.receivedProducts = "Tell us what you received.";
      if (values.resolution) choice("resolution", issueResolutions, "what you'd like us to do");
      if (!products.length) errors.products = "Select the product you wanted.";
    } else if (values.orderType === orderTypes[3]) {
      choice("delivery", deliveryIssues, "what's wrong with the delivery");
    }
  }
  if (values.topic === topics[4]) {
    required("orderNumber", "Order number"); required("orderDetails", "Order details"); required("productDetails", "Product details");
    choice("issue", issues, "an issue"); required("details", "Issue details");
    if (values.part && !productParts.includes(values.part)) errors.part = "Select which part has the problem."; choice("resolution", ["Return", "Exchange", "Refund"], "a preferred resolution");
  }
  if (values.topic === topics[5]) required("query", "Your question");
  // An order the customer's account didn't list: when they placed it (a real
  // date, not in the future) and what it's about, in their words.
  if (values.orderDate) {
    const date = /^\d{4}-\d{2}-\d{2}$/.test(values.orderDate) ? new Date(`${values.orderDate}T00:00:00Z`) : null;
    if (!date || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== values.orderDate) errors.orderDate = "Enter the date you placed the order.";
    else if (date.getTime() > Date.now() + 24 * 60 * 60 * 1000) errors.orderDate = "The order date can't be in the future.";
  }
  if ((values.orderNote?.length ?? 0) > 2000) errors.orderNote = "Use no more than 2000 characters.";
  const allowsImages = values.topic === topics[4] || values.topic === topics[5] || (values.topic === topics[3] && (values.orderType === orderTypes[1] || values.orderType === orderTypes[2]));
  if (allowsImages) {
    if (imagesRequired(values) && !files.length) errors.images = "Upload at least one image for this issue.";
    if (files.length > MAX_IMAGES) errors.images = `Upload no more than ${MAX_IMAGES} images.`;
    if (files.some(file => !["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size === 0 || file.size > MAX_IMAGE_BYTES)) errors.images = "Use non-empty JPG, PNG or WebP images, up to 10 MB each.";
  }
  return errors;
}

// ISO 3166-1 regions, including territories; labels are localized by Intl.
const regionCodes = "AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW";
const regionNames = new Intl.DisplayNames(["en"], { type: "region" });
export const countries = regionCodes.split(" ").map(code => ({ code, name: regionNames.of(code) || code })).sort((a, b) => a.name.localeCompare(b.name));

export const ticketStatuses = ["Open", "In progress", "Waiting on customer", "Resolved"] as const;
export const priorities = ["Low", "Normal", "High", "Urgent"] as const;
// Topic of tickets started from the storefront chat widget.
export const CHAT_TOPIC = "Live Chat";
export const MAX_MESSAGE_LENGTH = 10000;
export const ticketLabel = (number: number) => `#${number}`;

// Placeholders saved replies can use, with what each one inserts.
export const macroPlaceholders: [string, string][] = [
  ["customer.first_name", "Customer's first name"], ["customer.name", "Customer's full name"], ["ticket.number", "Ticket number"],
  ["ticket.topic", "Ticket topic"], ["order.number", "Order number from the request"], ["store.name", "Your store name"],
  ["order.carrier", "Shipping carrier, from Shopify"], ["order.tracking_number", "Tracking number"], ["order.tracking_url", "Tracking link"],
  ["order.shipment_status", "Latest delivery status, e.g. In transit"],
];

// The ticket's order tracking, from Shopify, for the order.* placeholders.
export type MacroOrder = { name: string; carrier: string; trackingNumber: string; trackingUrl: string; shipmentStatus: string };

// Fills a saved reply's placeholders. One with no value yet (say, no tracking
// number) is left as written, so the agent sees what still needs filling in.
export function fillMacro(body: string, ticket: { name: string; number: number; topic: string; details: Record<string, string> }, storeName: string, order?: MacroOrder | null) {
  const values: Record<string, string> = {
    "customer.first_name": ticket.name.trim().split(/\s+/)[0] || ticket.name,
    "customer.name": ticket.name,
    "ticket.number": `#${ticket.number}`,
    "ticket.topic": ticket.topic,
    "order.number": order?.name || ticket.details.orderNumber || "",
    "store.name": storeName,
    "order.carrier": order?.carrier || "",
    "order.tracking_number": order?.trackingNumber || "",
    "order.tracking_url": order?.trackingUrl || "",
    "order.shipment_status": order?.shipmentStatus || "",
  };
  return body.replace(/\{\{\s*([a-z_.]+)\s*\}\}/g, (match, key: string) => values[key] || match);
}

// Saved replies a new store starts with. category and subcategory are from
// help-desk-taxonomy.ts; empty means a general reply for any ticket.
export const defaultMacros = [
  { title: "Acknowledge and investigating", category: "", subcategory: "", body: "Hi {{ customer.first_name }},\n\nThanks for getting in touch about {{ ticket.topic }}. We're looking into this now and will update you shortly.\n\nBest regards,\n{{ store.name }}" },
  { title: "Request photos", category: "", subcategory: "", body: "Hi {{ customer.first_name }},\n\nSorry to hear about this. Could you send us a few clear photos of the product and its packaging? You can reply on your request page and we'll take it from there.\n\nThanks,\n{{ store.name }}" },
  { title: "Replacement on the way", category: "", subcategory: "", body: "Hi {{ customer.first_name }},\n\nGood news: we've arranged a replacement for order {{ order.number }}. You'll receive a shipping confirmation by email as soon as it's dispatched.\n\nThanks for your patience,\n{{ store.name }}" },
  { title: "Refund processed", category: "", subcategory: "", body: "Hi {{ customer.first_name }},\n\nWe've processed your refund for order {{ order.number }}. Depending on your bank, it can take 5-10 business days to appear on your statement.\n\nBest regards,\n{{ store.name }}" },
  { title: "Closing: resolved", category: "", subcategory: "", body: "Hi {{ customer.first_name }},\n\nWe're glad this is sorted. We'll mark ticket {{ ticket.number }} as resolved, but just reply if there's anything else we can help with.\n\nHave a great day,\n{{ store.name }}" },
  { title: "Broken on arrival: replacement", category: "Product Damage", subcategory: "", body: "Hi {{ customer.first_name }},\n\nWe're really sorry your case arrived broken. Thanks for the photos. We'll send a replacement for order {{ order.number }} and email you the tracking as soon as it ships. There's no need to send the damaged one back.\n\nBest regards,\n{{ store.name }}" },
  { title: "Shipping damage: photos of the box", category: "Shipping Damage", subcategory: "", body: "Hi {{ customer.first_name }},\n\nWe're sorry it arrived damaged. So we can sort this out quickly, please reply with a photo of the outer shipping box and one of the damaged part.\n\nThanks,\n{{ store.name }}" },
  { title: "Missing parts: sending now", category: "Missing Parts", subcategory: "", body: "Hi {{ customer.first_name }},\n\nSorry, part of order {{ order.number }} didn't make it into the box. We're sending the missing parts today and will email you the tracking as soon as they ship.\n\nThanks for your patience,\n{{ store.name }}" },
  { title: "Will it fit? (compatibility)", category: "Product Compatibility", subcategory: "", body: "Hi {{ customer.first_name }},\n\nGreat question. To make sure you get the right case, could you tell us which card or slab you want to display (for example PSA, BGS, CGC, a One Touch or a top loader) and whether it's in a sleeve?\n\nWe'll confirm the best fit for you.\n\nThanks,\n{{ store.name }}" },
  { title: "Assembly help", category: "Product Education", subcategory: "Assembly help", body: "Hi {{ customer.first_name }},\n\nHappy to help you put it together. Could you tell us which step you're on, or send a photo of where you're stuck? We'll walk you through it.\n\nThanks,\n{{ store.name }}" },
  { title: "Scratches: protective film", category: "Manufacturing Defect", subcategory: "Scratches", body: "Hi {{ customer.first_name }},\n\nThanks for the photos. Our acrylic ships with a thin protective film on both sides, which can look like scratches or haze. Please peel it gently from one corner on each side and let us know if the marks are still there.\n\nIf they are, we'll make it right.\n\nBest regards,\n{{ store.name }}" },
  { title: "Wrong item: we'll swap it", category: "Wrong Item Received", subcategory: "", body: "Hi {{ customer.first_name }},\n\nSorry, we sent the wrong item on order {{ order.number }}. We'll ship the right one to you and email the tracking as soon as it's on its way.\n\nThanks for your patience,\n{{ store.name }}" },
  { title: "Shipping update", category: "Shipping & Delivery", subcategory: "Track My Order", body: "Hi {{ customer.first_name }},\n\nThanks for checking in on order {{ order.number }}. We're looking up the latest tracking now and will update you here shortly.\n\nBest regards,\n{{ store.name }}" },
  { title: "Wholesale: next steps", category: "Wholesale Questions", subcategory: "", body: "Hi {{ customer.first_name }},\n\nThanks for your interest in stocking our cases. Could you share your store name, website and where you're based? Our wholesale team will get back to you with pricing and minimum order details.\n\nBest regards,\n{{ store.name }}" },
  { title: "Missing risers: sending now", category: "Missing Parts", subcategory: "Risers missing", body: "Hi {{ customer.first_name }},\n\nSorry, the risers didn't make it into your box for order {{ order.number }}. We're sending them out now and will email you the tracking as soon as they ship.\n\nThanks for your patience,\n{{ store.name }}" },
  { title: "Free sling bag missing", category: "Missing Parts", subcategory: "Free gift missing", body: "Hi {{ customer.first_name }},\n\nSorry, the free sling bag was left out of order {{ order.number }}. We're sending it to you now and will share the tracking once it ships.\n\nThanks,\n{{ store.name }}" },
  { title: "Broken risers: replacement", category: "Product Damage", subcategory: "Broken risers", body: "Hi {{ customer.first_name }},\n\nSorry one of your risers arrived broken. Thanks for letting us know. We'll send a replacement for order {{ order.number }} and email you the tracking once it ships.\n\nBest regards,\n{{ store.name }}" },
  { title: "Lock code help", category: "Product Education", subcategory: "Setting the lock code", body: "Hi {{ customer.first_name }},\n\nHappy to help with the lock. Could you tell us which case you have and send a short video of what happens when you set the code? We'll walk you through it, and if the lock is faulty we'll make it right.\n\nThanks,\n{{ store.name }}" },
  { title: "Delivered but Not Received", category: "Shipping & Delivery", subcategory: "Delivered but Not Received", body: "Hi {{ customer.first_name }},\n\nSorry your package hasn't turned up even though it shows as delivered. Please check with neighbours and around your building, as carriers sometimes leave parcels nearby. We're also opening a claim with the carrier for order {{ order.number }} and will update you here.\n\nBest regards,\n{{ store.name }}" },
  { title: "Cancellation request", category: "Orders", subcategory: "Cancel Order", body: "Hi {{ customer.first_name }},\n\nWe've received your request to cancel order {{ order.number }}. If it hasn't shipped yet we'll cancel it and refund you in full, and we'll confirm here once it's done.\n\nBest regards,\n{{ store.name }}" },
  { title: "International shipping", category: "Shipping & Delivery", subcategory: "International Shipping", body: "Hi {{ customer.first_name }},\n\nThanks for your interest. Could you share the full delivery address and the products you'd like? We'll check shipping options and costs to your location and get back to you.\n\nBest regards,\n{{ store.name }}" },
  { title: "Tracking details", category: "Shipping & Delivery", subcategory: "Track My Order", body: "Hi {{ customer.first_name }},\n\nThank you for reaching out about order {{ order.number }}. It shipped with {{ order.carrier }}, and its current status is: {{ order.shipment_status }}.\n\nTracking number: {{ order.tracking_number }}\nTrack your package: {{ order.tracking_url }}\n\nIf it hasn't arrived within a few days of the expected date, please reply here and we'll look into it right away.\n\nBest regards,\n{{ store.name }}" },
  { title: "Order already shipped", category: "Orders", subcategory: "Cancel Order", body: "Hi {{ customer.first_name }},\n\nThank you for letting us know. Order {{ order.number }} has already shipped with {{ order.carrier }}, so we're no longer able to cancel or change it.\n\nTracking number: {{ order.tracking_number }}\n\nOnce it arrives, you're welcome to request a return or exchange and we'll take care of it.\n\nBest regards,\n{{ store.name }}" },
  { title: "Return instructions", category: "Returns", subcategory: "", body: "Hi {{ customer.first_name }},\n\nNo problem. We'll send you the return instructions for order {{ order.number }} here shortly. Please keep the case and packaging in their original condition.\n\nThanks,\n{{ store.name }}" },
];

// Labels for submitted fields, in display order. Name, email and topic are
// shown separately in the admin ticket header and the notification email.
export const fieldLabels: Record<string, string> = {
  phone: "Phone", orderNumber: "Order number", orderDate: "Order date", orderNote: "About the order", defects: "What's wrong", orderType: "Order query", update: "Order update", cancelReason: "Cancellation reason",
  shipName: "New address: recipient", shipAddress1: "New address: street", shipAddress2: "New address: apartment, suite", shipCity: "New address: city",
  shipProvince: "New address: state or province", shipZip: "New address: ZIP or postal code", shipCountry: "New address: country", shipPhone: "New address: phone", delivery: "Delivery problem",
  lostPreference: "Would like", shippingMethod: "Shipping method", addedProducts: "Products to add", chargesAccepted: "Price difference confirmed first", issue: "Issue", part: "Part with the problem", returnCondition: "Unused, in original packaging", resolution: "Requested resolution", replacement: "Replacement wanted", purchasedFrom: "Bought from", purchaseDate: "Bought in (month)",
  orderDetails: "Order details", productDetails: "Product details",
  details: "Details", existing: "Existing partner", registeredEmail: "Registered email", query: "Query",
  country: "Country", address: "Address", otherDetails: "Other details", transcript: "Chat transcript", quantities: "Quantities",
};
export const countryName = (code: string) => countries.find(country => country.code === code)?.name || code;

// Tags drawn from what the customer chose in the form, so tickets are tagged
// the same way every time: topic, query type, issue and the resolution asked for.
const TAGS_BY_VALUE: Record<string, string[]> = {
  [topics[0]]: ["shipping"], [topics[1]]: ["wholesale"], [topics[2]]: ["affiliate"], [topics[4]]: ["return"], [CHAT_TOPIC]: ["chat"],
  [orderTypes[0]]: ["order-update"], [orderTypes[1]]: ["product-issue"], [orderTypes[2]]: ["wrong-item"],
  [updates[0]]: ["change-product"], [updates[1]]: ["address-change"], [updates[2]]: ["cancel"],
  [orderTypes[3]]: ["order-status"], [deliveryIssues[1]]: ["not-received"], [deliveryIssues[2]]: ["partial-delivery"], [deliveryIssues[3]]: ["expedite"],
  [productParts[2]]: ["risers"], [productParts[1]]: ["lid"], [productParts[4]]: ["lock"], [productParts[5]]: ["wheels"], [productParts[8]]: ["free-gift"],
  [issues[0]]: ["defective"], [issues[1]]: ["wrong-item"], [issues[2]]: ["missing-item"], [issues[3]]: ["ordered-wrong"],
  Return: ["return"], Exchange: ["exchange"], Refund: ["refund"],
};
const KEYWORD_TAGS: [RegExp, string][] = [
  [/\b(broken|crack(ed)?|damaged?|scratch(ed)?|shatter(ed)?)\b/i, "damaged"], [/\b(late|delay(ed)?|not (arrived|received)|where is|tracking)\b/i, "shipping-delay"],
  [/\b(cancel(led)?|cancellation)\b/i, "cancel"], [/\b(urgent|asap|immediately)\b/i, "urgent"],
];

// Suggested tags for a ticket: from the request first, then the store's most-used
// tags. Tags the ticket already has are left out.
export function suggestTags(ticket: { topic: string; details: Record<string, string>; tags: string }, usedTags: string[], limit = 8) {
  const current = new Set(ticket.tags.split(",").map((tag) => tag.trim().toLowerCase()).filter(Boolean));
  const fromRequest = [ticket.topic, ticket.details.orderType, ticket.details.update, ticket.details.delivery, ticket.details.issue, ticket.details.part, ticket.details.resolution]
    .flatMap((value) => (value && TAGS_BY_VALUE[value]) || []);
  const text = [ticket.details.details, ticket.details.query, ticket.details.productDetails, ticket.details.orderDetails].filter(Boolean).join(" ");
  const fromText = KEYWORD_TAGS.filter(([pattern]) => pattern.test(text)).map(([, tag]) => tag);
  const counts = new Map<string, number>();
  for (const tag of usedTags.flatMap((value) => value.split(",")).map((tag) => tag.trim().toLowerCase()).filter(Boolean)) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  const popular = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([tag]) => tag);
  const suggested = [...new Set([...fromRequest, ...fromText])].filter((tag) => !current.has(tag));
  const others = popular.filter((tag) => !current.has(tag) && !suggested.includes(tag));
  return { fromRequest: suggested.slice(0, limit), popular: others.slice(0, Math.max(0, limit - suggested.length)) };
}
