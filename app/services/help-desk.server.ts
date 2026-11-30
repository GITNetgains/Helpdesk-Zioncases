import { randomBytes } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import { categoryKeys, classifyTicket, classifyWithChoice, resolutionKeys, rootCauseKeys, subcategoryKeys, taxonomyLabel } from "./help-desk-taxonomy";
import { loadTaxonomy } from "./help-desk-taxonomy.server";
import { loadCustomerForm } from "./help-desk-form.server";
import { asksToClearChat, CHAT_ARCHIVED, CHAT_CLEARED, readAssistantCopy, withFirstName } from "./help-desk-assistant";
import { ADDRESS_FIELDS, cancelScopes, CHAT_TOPIC, editActions, deliveryIssues, imagesRequired, shippingMethods, isLostClaim, isMissingClaim, isReturnClaim, isWarrantyClaim, lostPreferences, returnResolutions, ticketStatuses, countries, MAX_IMAGES, MAX_IMAGE_BYTES, MAX_MESSAGE_LENGTH, MAX_VIDEO_BYTES, VIDEO_FORMATS_LABEL, looksLikeVideo, videoFormat, issueResolutions, orderTypes, priorities, productParts, topics, updates, validateHelpDesk, type HelpDeskValues } from "./help-desk";

const fields = ["name", "email", "phone", "topic", "country", "address", "otherDetails", "existing", "registeredEmail", "query", "orderNumber", "orderType", "update", "cancelReason", "cancelScope", ...ADDRESS_FIELDS, "delivery", "issue", "part", "returnCondition", "lostPreference", "shippingMethod", "addedProducts", "chargesAccepted", "details", "orderDetails", "productDetails", "resolution", "replacement", "purchasedFrom", "purchaseDate", "orderDate", "orderNote"];
// created is false when a retried submission returns the ticket saved earlier.
export type TicketResult = { errors: Record<string, string>; ticketId?: string; number?: number; token?: string; created?: boolean };

export async function readHelpDeskForm(request: Request) {
  // Room for the images and a reply's video.
  const limit = MAX_IMAGES * MAX_IMAGE_BYTES + MAX_VIDEO_BYTES + 256 * 1024;
  const reader = request.body?.getReader();
  if (!reader) throw new Error("Empty request");
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) { await reader.cancel(); throw new Error("Request too large"); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  return new Response(Buffer.concat(chunks), { headers: { "Content-Type": request.headers.get("Content-Type") || "" } }).formData();
}

export async function submitTicket(db: PrismaClient, shop: string, form: FormData, customerId = ""): Promise<TicketResult> {
  const values: HelpDeskValues = {};
  for (const field of fields) {
    const value = form.get(field);
    if (typeof value === "string") values[field] = value.trim();
  }
  const shipping = values.topic === topics[0];
  const partner = values.topic === topics[1] || values.topic === topics[2];
  const order = values.topic === topics[3];
  const returns = values.topic === topics[4];
  const question = values.topic === topics[5];
  const active = new Set(["name", "email", "phone", "topic",
    ...(shipping ? ["country", "address", "otherDetails", "shippingMethod"] : []),
    ...(partner ? ["existing", "query", ...(values.existing === "Yes" ? ["registeredEmail"] : [])] : []),
    ...(order || returns ? ["orderNumber", "details"] : []),
    // An order their account didn't list: when it was placed, and what it's about.
    ...(order || returns || question ? ["orderDate", "orderNote"] : []),
    ...(order ? ["orderType", ...(values.orderType === orderTypes[0] ? ["update", ...(values.update === updates[0] ? ["addedProducts", "chargesAccepted"] : []), ...(values.update === updates[2] ? ["cancelReason", "cancelScope"] : []), ...(values.update === updates[1] ? ADDRESS_FIELDS : [])] : []), ...(values.orderType === orderTypes[1] ? ["issue", "part", "returnCondition", "resolution", "replacement", "purchasedFrom", "purchaseDate"] : []), ...(values.orderType === orderTypes[2] ? ["returnCondition", "resolution", "replacement"] : []), ...(values.orderType === orderTypes[3] ? ["delivery", ...(values.delivery === deliveryIssues[8] ? ["lostPreference"] : [])] : [])] : []),
    ...(returns ? ["orderDetails", "productDetails", "issue", "part", "resolution"] : []),
    // country: where it ships to, for a customs or tax question.
    ...(question ? ["query", "orderNumber", "country"] : []),
  ]);
  for (const key of Object.keys(values)) if (!active.has(key)) delete values[key];
  const wrongProduct = order && values.orderType === orderTypes[2];
  // The category the customer picked is stored on the ticket, not with the request's fields.
  const chosen = { category: String(form.get("category") ?? "").trim(), subcategory: String(form.get("subcategory") ?? "").trim() };
  // A damaged or defective item to send back (isReturnClaim): unused, in its packaging, for a refund or an exchange.
  // A wrong item is returned the same way (without the 6-month window: the mistake was ours).
  const returnClaim = isReturnClaim(values, chosen.category) || Boolean(wrongProduct);
  // A missing part: the part itself is replaced once the team confirms it.
  const missingClaim = isMissingClaim(values);
  // A warranty claim: the team decides the solution, so the customer asks for none.
  const warrantyClaim = isWarrantyClaim(values, chosen.category);
  if (!returnClaim) delete values.returnCondition;
  // A damaged, defective or missing item: the products it's about, and an optional video.
  const productIssue = order && values.orderType === orderTypes[1];
  // Damaged or defective: what exactly is wrong, ticked (the team filters by it).
  const defects = productIssue ? [...new Set(form.getAll("defects").filter((value): value is string => typeof value === "string").map((value) => value.trim().slice(0, 80)).filter(Boolean))].slice(0, 12) : [];
  if (defects.length) values.defects = defects.join(", ");
  // A cancellation of selected items: the order lines picked (LineItem gids).
  const cancelItems = order && values.orderType === orderTypes[0] && values.update === updates[2] && values.cancelScope === cancelScopes[1];
  // Editing the order: the order lines picked to change (LineItem gids).
  const editItems = order && values.orderType === orderTypes[0] && values.update === updates[0];
  let editProblem = "";
  // A lost package: the products that didn't arrive, and sent again or refunded.
  const lostClaim = isLostClaim(values);
  // A product question: the product it's about, if they picked one.
  const productQuestion = question && ["Product Compatibility", "Product Education"].includes(chosen.category);
  const products = shipping || wrongProduct || productIssue || cancelItems || editItems || lostClaim || productQuestion ? form.getAll("products").filter((value): value is string => typeof value === "string") : [];
  // Editing: what to do with each order line picked, and the products to add (JSON from the form).
  if (editItems) {
    const text = (key: string, max = 200) => String(form.get(key) ?? "").trim().slice(0, max);
    const lines = [...new Set(products)].slice(0, 50).map((id) => {
      const action = editActions.includes(text(`itemAction:${id}`)) ? text(`itemAction:${id}`) : "";
      const wanted = Math.trunc(Number(text(`itemWanted:${id}`)));
      return {
        id, title: text(`itemTitle:${id}`) || "Item", action,
        quantity: action === editActions[1] && Number.isFinite(wanted) ? Math.min(Math.max(wanted, 1), 999) : action === editActions[0] ? 0 : null,
        variant: action === editActions[2] ? text(`itemVariant:${id}`) : "",
      };
    });
    let adds: { id: string; title: string; quantity: number }[] = [];
    try {
      const parsed = JSON.parse(text("addedItems", 20000) || "[]") as { id?: unknown; title?: unknown; quantity?: unknown }[];
      adds = (Array.isArray(parsed) ? parsed : []).filter((entry) => typeof entry?.id === "string" && /^gid:\/\/shopify\/Product\/\d+$/.test(entry.id)).slice(0, 20)
        .map((entry) => ({ id: entry.id as string, title: String(entry.title ?? "Product").trim().slice(0, 200), quantity: Math.min(Math.max(Math.trunc(Number(entry.quantity)) || 1, 1), 99) }));
    } catch { adds = []; }
    const note = values.details ?? "";
    values.addedProducts = adds.map((entry) => `${entry.title} × ${entry.quantity}`).join(", ");
    values.details = [
      ...lines.map((line) => `${line.title}: ${line.action === editActions[0] ? "Remove" : line.action === editActions[1] ? `change quantity to ${line.quantity}` : line.action === editActions[2] ? `change to ${line.variant || "another color or size"}` : "change"}`),
      ...adds.map((entry) => `Add: ${entry.title} × ${entry.quantity}`),
      note,
    ].filter(Boolean).join("\n");
    values.editRequest = JSON.stringify({ lines, adds });
    editProblem = lines.some((line) => !line.action) ? "Choose what you'd like to do with each item."
      : lines.some((line) => line.action === editActions[2] && !line.variant) ? "Tell us which color or size you'd like." : "";
  }
  const receivedProducts = wrongProduct ? form.getAll("receivedProducts").filter((value): value is string => typeof value === "string") : [];
  // A product issue or wrong item: for each product picked from the order,
  // what's wrong with it (or what came instead) and its own photos and video,
  // so the team knows which is which.
  const fileList = (key: string) => form.getAll(key).filter((value): value is File => typeof value !== "string" && Boolean(value.name));
  // Each product can also name its part and how many are affected and, for a
  // wrong item, the variant they wanted or how many arrived and how many they want.
  const perProduct = productIssue || wrongProduct ? [...new Set(products)].slice(0, 20).map((id) => {
    const text = (key: string, max = 200) => String(form.get(`${key}:${id}`) ?? "").trim().slice(0, max);
    const count = (key: string, min: number) => (text(key) === "" ? null : Math.min(Math.max(Math.trunc(Number(text(key))) || 0, min), 999));
    // A part outside the list ("Whole item") stands as the note when there's none.
    const part = productParts.includes(text("itemPart")) ? text("itemPart") : "";
    const quantity = count("itemQty", 1) ?? 1;
    const variant = text("itemVariant");
    const received = count("itemReceived", 0);
    const wanted = count("itemWanted", 1);
    const asked = [variant && `wants ${variant}`, received !== null && `received ${received}`, wanted !== null && `wants ${wanted}`].filter(Boolean).join(", ");
    // What they'd like for this product: a refund, or a replacement (and with what).
    const resolution = warrantyClaim ? "" : missingClaim ? "Replacement" : (returnClaim ? returnResolutions : issueResolutions).includes(text("itemResolution")) ? text("itemResolution") : "";
    const replacement = !missingClaim && (resolution === "Replacement" || resolution === "Exchange") ? text("itemReplacement", 1000) : "";
    return { id, title: text("itemTitle"), note: text("itemNote", 5000) || (part ? "" : text("itemPart")), part, quantity, asked, resolution, replacement, images: fileList(`images:${id}`), videos: fileList(`videos:${id}`) };
  }).filter((item) => item.note || item.part || item.asked || item.images.length || item.videos.length) : [];
  // Shipping products: how many of each they want, as the team reads it.
  if (shipping && products.length && form.has(`itemQty:${products[0]}`)) {
    values.quantities = [...new Set(products)].slice(0, 20).map((id) => {
      const quantity = Math.min(99, Math.max(1, Math.trunc(Number(form.get(`itemQty:${id}`))) || 1));
      return `${String(form.get(`itemTitle:${id}`) ?? "").trim().slice(0, 200) || "Product"} × ${quantity}`;
    }).join("\n");
  }
  if (perProduct.length) {
    const wants = (item: (typeof perProduct)[number]) => item.resolution && `${item.resolution}${item.replacement ? `: ${item.replacement}` : ""}`;
    values.details = perProduct.map((item) => `${item.title || "Product"}${item.part ? ` (${item.part})` : ""}${item.quantity > 1 ? ` × ${item.quantity}` : ""}: ${[item.asked, item.note].filter(Boolean).join(". ") || item.part}${item.resolution ? ` → ${wants(item)}` : ""}`).join("\n\n");
    // The ticket's own request: the products' answer when they agree (else the first one's), and every replacement wanted.
    const answers = [...new Set(perProduct.map((item) => item.resolution).filter(Boolean))];
    if (answers.length) values.resolution = answers[0];
    const replacements = perProduct.filter((item) => item.replacement).map((item) => `${item.title || "Product"} → ${item.replacement}`);
    if (replacements.length) values.replacement = replacements.join("; ");
    // The first product's part refines the ticket's sub-category (a missing lid is "Lids or panels missing").
    const part = perProduct.find((item) => item.part)?.part;
    if (productIssue && part) values.part = part;
  }
  // Checked per product below; the overall rules see one product's worth.
  const files = perProduct.length ? perProduct.flatMap((item) => item.images).slice(0, MAX_IMAGES)
    : returns || question || lostClaim || (order && (values.orderType === orderTypes[1] || wrongProduct)) ? fileList("images") : [];
  const errors = validateHelpDesk(values, products, files, receivedProducts, await loadCustomerForm(db, shop));
  const image = (file: File) => ["image/jpeg", "image/png", "image/webp"].includes(file.type) && file.size > 0 && file.size <= MAX_IMAGE_BYTES;
  const video = (file: File) => looksLikeVideo(file) && file.size > 0 && file.size <= MAX_VIDEO_BYTES;
  if (perProduct.some((item) => !item.note && !item.part && !item.asked)) errors.details = "Tell us what's wrong with each product.";
  if (editProblem) errors.products = editProblem;
  // International shipping: the team sends a quote. The form shows live rates
  // instead of asking for Regular or Expedited; a method sent anyway must be one of them.
  const quote = shipping && chosen.subcategory === "International Shipping";
  if (quote && values.shippingMethod && !shippingMethods.includes(values.shippingMethod)) errors.shippingMethod = "Choose Regular or Expedited shipping.";
  if (!quote || !values.shippingMethod) delete values.shippingMethod;
  if (lostClaim) {
    if (!products.length) errors.products = "Select the missing products.";
    if (!lostPreferences.includes(values.lostPreference ?? "")) errors.lostPreference = "Choose whether you'd like the product sent again or a refund.";
    if (!values.details?.trim()) errors.details = "Tell us a little about what happened.";
  }
  if (returnClaim) {
    if (values.returnCondition !== "Yes") errors.returnCondition = "Returns are accepted only unused and in the original packaging. Confirm this to continue.";
    if (perProduct.some((item) => !item.resolution)) errors.resolution = "Choose a refund or an exchange for each product.";
  }
  if (imagesRequired(values) && perProduct.some((item) => !item.images.length)) errors.images = "Add a photo of each product.";
  if (perProduct.some((item) => item.images.length > MAX_IMAGES || !item.images.every(image))) errors.images = `Use up to ${MAX_IMAGES} JPG, PNG or WebP images per product, 10 MB each.`;
  if (perProduct.some((item) => item.videos.length > 1)) errors.videos = "Attach one video per product.";
  else if (perProduct.some((item) => !item.videos.every(video))) errors.videos = `Use a video (${VIDEO_FORMATS_LABEL}), up to 50 MB.`;
  for (const [key, value] of Object.entries(values)) if (value.length > 5000) errors[key] = "Use no more than 5,000 characters.";
  if (values.country && !countries.some(country => country.code === values.country)) errors.country = "Select a valid country.";
  // A product, or (picked from the order) the order line of a product since deleted.
  const validIds = (ids: string[]) => ids.length <= 100 && ids.every(id => /^gid:\/\/shopify\/(Product|LineItem)\/\d+$/.test(id));
  if (!validIds(products) || ((cancelItems || editItems) && !products.every((id) => id.startsWith("gid://shopify/LineItem/")))) errors.products = "Select up to 100 valid products.";
  if (!validIds(receivedProducts)) errors.receivedProducts = "Select up to 100 valid products.";
  const requestKey = form.get("requestKey");
  if (typeof requestKey !== "string" || !/^[a-zA-Z0-9-]{16,80}$/.test(requestKey)) errors.form = "Reload the page and try again.";
  if (Object.keys(errors).length) return { errors };
  const existing = await db.helpDeskTicket.findUnique({ where: { shop_requestKey: { shop, requestKey: requestKey as string } }, select: { id: true, number: true, accessToken: true } });
  if (existing) return { errors: {}, ticketId: existing.id, number: existing.number, token: existing.accessToken, created: false };
  const images = await readImages(perProduct.length ? [] : files);
  if ("error" in images) return { errors: { images: images.error } };
  const productFiles = [];
  for (const item of perProduct) {
    const shots = await readImages(item.images);
    if ("error" in shots) return { errors: { images: shots.error } };
    const clip = await readVideos(item.videos);
    if ("error" in clip) return { errors: { videos: clip.error } };
    productFiles.push(...[...shots.attachments, ...clip.attachments].map((file) => ({ ...file, productId: item.id })));
  }
  const videos = productIssue ? form.getAll("videos").filter((value): value is File => typeof value !== "string" && Boolean(value.name)) : [];
  if (videos.length > 1) return { errors: { videos: "Attach one video." } };
  if (videos.some((file) => !looksLikeVideo(file) || !file.size || file.size > MAX_VIDEO_BYTES)) return { errors: { videos: `Use a video (${VIDEO_FORMATS_LABEL}), up to 50 MB.` } };
  const clips = await readVideos(videos);
  if ("error" in clips) return { errors: { videos: clips.error } };
  const filed = classifyWithChoice(values.topic, values, chosen);
  const duplicate = await openRequestFor(db, shop, values, filed);
  if (duplicate) return { errors: { form: `You already have an open request about this (#${duplicate}). Please continue on that request: our team will reply there.` } };
  // A request to cancel the order (or some of its items) waits for the team's decision.
  const cancellation = order && values.orderType === orderTypes[0] && values.update === updates[2];
  // So does a new shipping address.
  const addressChange = order && values.orderType === orderTypes[0] && values.update === updates[1];
  if (addressChange) values.shipCountry = values.shipCountry.toUpperCase();
  return createNumberedTicket(db, {
    ...(cancellation ? { cancelStatus: "Pending", tags: "cancel" } : {}),
    ...(addressChange ? { addressStatus: "Pending", tags: "address-change" } : {}),
    ...(returnClaim ? { returnStatus: "Pending", tags: "return" } : {}),
    ...(editItems ? { editStatus: "Pending", tags: "order-edit" } : {}),
    ...(missingClaim ? { replacementStatus: "Pending", replacementKind: "missing", tags: "missing-part" } : {}),
    ...(warrantyClaim ? { replacementStatus: "Pending", replacementKind: "warranty", tags: "warranty" } : {}),
    ...(quote ? { quoteStatus: "Pending", tags: "shipping-quote" } : {}),
    ...(lostClaim ? { replacementStatus: "Pending", replacementKind: "lost", replacementSolution: values.lostPreference, tags: "lost-package" } : {}),
    shop, requestKey: requestKey as string, name: values.name, email: values.email, topic: values.topic, details: JSON.stringify(values), ...filed,
    products: JSON.stringify([...new Set(products)]), receivedProducts: JSON.stringify([...new Set(receivedProducts)]),
    customerId: /^\d+$/.test(customerId) ? customerId : "", attachments: { create: [...images.attachments, ...clips.attachments, ...productFiles] },
  });
}

// One open request per issue: the number of the customer's request (same
// email) that isn't resolved yet, about the same issue and the same order (or
// both about none), or null. General questions can differ, so they never clash.
const normalOrder = (value = "") => value.replace(/[#\s]/g, "").toLowerCase();
async function openRequestFor(db: PrismaClient, shop: string, values: HelpDeskValues, filed: { category: string; subcategory: string }) {
  if (!filed.category || !filed.subcategory || filed.category === "Other" || !values.email) return null;
  const open = await db.helpDeskTicket.findMany({
    where: { shop, channel: "form", status: { not: "Resolved" }, category: filed.category, subcategory: filed.subcategory },
    select: { number: true, email: true, details: true }, orderBy: { createdAt: "desc" }, take: 200,
  });
  const email = values.email.toLowerCase();
  const order = normalOrder(values.orderNumber);
  const match = open.find((ticket) => {
    if (ticket.email.toLowerCase() !== email) return false;
    try { return normalOrder(String((JSON.parse(ticket.details) as HelpDeskValues).orderNumber ?? "")) === order; } catch { return false; }
  });
  return match?.number ?? null;
}

// Checks each image's bytes match its declared type, so a renamed file can't pass as an image.
export async function readImages(files: File[]): Promise<{ error: string } | { attachments: { name: string; type: string; data: Uint8Array<ArrayBuffer> }[] }> {
  const attachments = [];
  for (const file of files) {
    const data = new Uint8Array(await file.arrayBuffer());
    const bytes = Buffer.from(data.buffer);
    const valid = file.type === "image/png" ? bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))
      : file.type === "image/jpeg" ? bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255
      : file.type === "image/webp" && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP";
    if (!valid) return { error: "An attachment does not match its image format. Choose JPG, PNG or WebP images." };
    attachments.push({ name: file.name.slice(0, 200), type: file.type, data });
  }
  return { attachments };
}

// The same for a video, in any common format: its bytes say which (videoFormat),
// and that's the type it's stored with, whatever the browser called it.
export async function readVideos(files: File[]): Promise<{ error: string } | { attachments: { name: string; type: string; data: Uint8Array<ArrayBuffer> }[] }> {
  const attachments = [];
  for (const file of files) {
    const data = new Uint8Array(await file.arrayBuffer());
    const type = videoFormat(data);
    if (!type) return { error: "This file isn't a video we can read. Try another video file." };
    attachments.push({ name: file.name.slice(0, 200), type, data });
  }
  return { attachments };
}

type NewTicket = Omit<Prisma.HelpDeskTicketUncheckedCreateInput, "number" | "accessToken" | "lastActivityAt"> & { requestKey: string };

// Creates a ticket with the shop's next number and a tracking token. A
// concurrent submission that takes the same number fails the unique index, so
// retry with the next one; a retried request (same requestKey) returns the
// ticket saved first.
async function createNumberedTicket(db: PrismaClient, data: NewTicket): Promise<TicketResult> {
  const { shop, requestKey } = data;
  for (let attempt = 0; ; attempt++) {
    const last = await db.helpDeskTicket.findFirst({ where: { shop }, orderBy: { number: "desc" }, select: { number: true } });
    try {
      const ticket = await db.helpDeskTicket.create({
        data: { ...data, number: Math.max(1000, last?.number ?? 0) + 1, accessToken: randomBytes(24).toString("hex"), lastActivityAt: new Date() },
        select: { id: true, number: true, accessToken: true },
      });
      return { errors: {}, ticketId: ticket.id, number: ticket.number, token: ticket.accessToken, created: true };
    } catch (error) {
      if ((error as { code?: string }).code !== "P2002" || attempt >= 5) throw error;
      const saved = await db.helpDeskTicket.findUnique({ where: { shop_requestKey: { shop, requestKey } }, select: { id: true, number: true, accessToken: true } });
      if (saved) return { errors: {}, ticketId: saved.id, number: saved.number, token: saved.accessToken, created: false };
    }
  }
}

export { CHAT_TOPIC };

// allowPhotos / allowVideos: "true" or "false", whether the customer may add photos / a video to their replies.
export type TicketChanges = { status?: string; priority?: string; assignee?: string; tags?: string; category?: string; subcategory?: string; rootCause?: string; resolutionType?: string; allowPhotos?: string; allowVideos?: string };

// Classification fields an agent can change, with the label used on the timeline.
const CLASSIFICATION = [["category", "Category"], ["subcategory", "Sub-category"], ["rootCause", "Root cause"], ["resolutionType", "Resolution"]] as const;

// Classifies tickets saved before classification existed, and ones whose
// category was renamed or removed from the taxonomy, a batch at a time.
export async function classifyUnsorted(db: PrismaClient, shop: string, limit = 200) {
  const tickets = await db.helpDeskTicket.findMany({
    where: { shop, OR: [{ category: "" }, { category: { notIn: categoryKeys(await loadTaxonomy(db, shop), true) } }] }, select: { id: true, topic: true, details: true }, take: limit,
  });
  for (const ticket of tickets) {
    let details: Record<string, string> = {};
    try { details = JSON.parse(ticket.details) as Record<string, string>; } catch { /* keep empty */ }
    await db.helpDeskTicket.update({ where: { id: ticket.id }, data: classifyTicket(ticket.topic, details) });
  }
  return tickets.length;
}

const cleanTags = (tags: string) => [...new Set(tags.split(",").map(tag => tag.trim().slice(0, 40)).filter(Boolean))].slice(0, 20).join(", ");

// Applies property changes to the shop's tickets and logs each change on the
// ticket's timeline. Returns how many tickets were found, or -1 for an invalid value.
export async function updateTickets(db: PrismaClient, shop: string, ids: string[], changes: TicketChanges, author = "Staff") {
  if (changes.status !== undefined && !ticketStatuses.includes(changes.status as typeof ticketStatuses[number])) return -1;
  if (changes.priority !== undefined && !priorities.includes(changes.priority as typeof priorities[number])) return -1;
  if (changes.assignee !== undefined && changes.assignee.length > 80) return -1;
  // Empty clears a classification field. Values are checked against the store's own list (Settings › Categories).
  const classifying = [changes.category, changes.subcategory, changes.rootCause, changes.resolutionType].some((value) => value !== undefined);
  const taxonomy = classifying ? await loadTaxonomy(db, shop) : null;
  if (changes.category && !categoryKeys(taxonomy!, true).includes(changes.category)) return -1;
  if (changes.rootCause && !rootCauseKeys(taxonomy!, true).includes(changes.rootCause)) return -1;
  if (changes.resolutionType && !resolutionKeys(taxonomy!, true).includes(changes.resolutionType)) return -1;
  if (changes.allowPhotos !== undefined && !["true", "false"].includes(changes.allowPhotos)) return -1;
  if (changes.allowVideos !== undefined && !["true", "false"].includes(changes.allowVideos)) return -1;
  const tickets = await db.helpDeskTicket.findMany({ where: { shop, id: { in: ids.slice(0, 100) } } });
  if (changes.subcategory && tickets.some((ticket) => !subcategoryKeys(taxonomy!, changes.category ?? ticket.category, true).includes(changes.subcategory!))) return -1;
  for (const ticket of tickets) {
    const data: Prisma.HelpDeskTicketUpdateInput = {};
    const events: string[] = [];
    if (changes.status !== undefined && changes.status !== ticket.status) {
      data.status = changes.status;
      data.resolvedAt = changes.status === "Resolved" ? new Date() : null;
      events.push(`Status changed from ${ticket.status} to ${changes.status}`);
    }
    if (changes.priority !== undefined && changes.priority !== ticket.priority) {
      data.priority = changes.priority;
      events.push(`Priority changed from ${ticket.priority} to ${changes.priority}`);
    }
    if (changes.assignee !== undefined && changes.assignee.trim() !== ticket.assignee) {
      data.assignee = changes.assignee.trim();
      events.push(data.assignee ? `Assigned to ${data.assignee}` : "Unassigned");
    }
    if (changes.tags !== undefined && cleanTags(changes.tags) !== ticket.tags) {
      data.tags = cleanTags(changes.tags);
      events.push(data.tags ? `Tags set to ${data.tags}` : "Tags removed");
    }
    if (changes.allowPhotos !== undefined && (changes.allowPhotos === "true") !== ticket.allowPhotos) {
      data.allowPhotos = changes.allowPhotos === "true";
      events.push(data.allowPhotos ? "Photo uploads turned on for the customer" : "Photo uploads turned off for the customer");
    }
    if (changes.allowVideos !== undefined && (changes.allowVideos === "true") !== ticket.allowVideos) {
      data.allowVideos = changes.allowVideos === "true";
      events.push(data.allowVideos ? "Video uploads turned on for the customer" : "Video uploads turned off for the customer");
    }
    // A new category drops a sub-category that doesn't belong to it.
    const category = changes.category ?? ticket.category;
    const subcategory = changes.subcategory ?? (changes.category !== undefined && !subcategoryKeys(taxonomy!, category, true).includes(ticket.subcategory) ? "" : undefined);
    const classification = { ...changes, subcategory };
    for (const [key, label] of CLASSIFICATION) {
      const value = classification[key];
      if (value === undefined || value === ticket[key]) continue;
      data[key] = value;
      // On the timeline as the team names it.
      const shown = taxonomyLabel(taxonomy!, key === "resolutionType" ? "resolution" : key, value, category);
      events.push(value ? `${label} set to ${shown}` : `${label} cleared`);
    }
    if (!events.length) continue;
    await db.helpDeskTicket.update({
      where: { id: ticket.id },
      data: { ...data, messages: { create: events.map(body => ({ kind: "event", author, body })) } },
    });
    if (data.status === "Resolved") await archiveCustomerChat(db, ticket.id);
  }
  return tickets.length;
}

// Resolved: the customer's chat is cleared on their request page, and the
// team keeps the whole conversation (with a note where it was cleared). A
// reply sent with "Send and resolve" a moment ago stays, so the customer
// still reads the team's last words.
async function archiveCustomerChat(db: PrismaClient, ticketId: string, now = new Date()) {
  const last = await db.helpDeskMessage.findFirst({ where: { ticketId, kind: "reply", createdAt: { gte: new Date(now.getTime() - 10_000) } }, orderBy: { createdAt: "desc" }, select: { createdAt: true } });
  await db.helpDeskMessage.create({ data: { ticketId, kind: "event", author: "Help Desk", body: CHAT_ARCHIVED, createdAt: last ? new Date(last.createdAt.getTime() - 1) : now } });
}

export async function updateTicketStatus(db: PrismaClient, shop: string, id: string, status: string) {
  return (await updateTickets(db, shop, [id], { status })) === 1;
}

export type MessageResult = { errors: Record<string, string>; messageId?: string; ticketId?: string };

const checkBody = (body: string) => !body ? "Write a message first."
  : body.length > MAX_MESSAGE_LENGTH ? `Use no more than ${MAX_MESSAGE_LENGTH.toLocaleString("en")} characters.` : "";

// Adds a staff reply (visible to the customer) or an internal note. A reply
// counts as the first response and, unless a status is given, moves an
// unresolved ticket to "Waiting on customer".
export async function addStaffMessage(db: PrismaClient, shop: string, id: string, input: { kind: string; body: string; author: string; status?: string }): Promise<MessageResult> {
  const body = input.body.trim();
  if (!["reply", "note"].includes(input.kind)) return { errors: { form: "Choose a reply or an internal note." } };
  if (checkBody(body)) return { errors: { body: checkBody(body) } };
  if (input.status && !ticketStatuses.includes(input.status as typeof ticketStatuses[number])) return { errors: { form: "Select a valid status." } };
  const ticket = await db.helpDeskTicket.findFirst({ where: { id, shop } });
  if (!ticket) return { errors: { form: "This ticket no longer exists." } };
  const author = input.author.trim().slice(0, 80) || "Staff";
  const now = new Date();
  const message = await db.helpDeskMessage.create({ data: { ticketId: ticket.id, kind: input.kind, author, body } });
  if (input.kind === "reply") {
    // A person has answered: the request no longer waits for one, so its
    // needs-human flag comes off (the assistant stays quiet for a while after a reply).
    const tags = ticket.tags.split(",").map((tag) => tag.trim()).filter((tag) => tag && tag !== "needs-human").join(",");
    await db.helpDeskTicket.update({ where: { id: ticket.id }, data: { lastActivityAt: now, unread: false, humanRequestedAt: null, tags, ...(ticket.firstResponseAt ? {} : { firstResponseAt: now }) } });
  }
  const status = input.status || (input.kind === "reply" && ticket.status !== "Resolved" ? "Waiting on customer" : "");
  if (status) await updateTickets(db, shop, [ticket.id], { status }, author);
  return { errors: {}, messageId: message.id, ticketId: ticket.id };
}

// A customer's reply from their tracking page. Reopens waiting or resolved tickets.
export const MAX_REPLY_IMAGES = 3;

// Customers can message any request that isn't resolved: the request page's
// assistant answers what it can, and passes the rest to the team. Live chats
// stay open so the chat keeps flowing.
export const customerCanReply = (ticket: { channel: string; status: string }) => ticket.channel === "chat" || ticket.status !== "Resolved";

export async function addCustomerMessage(db: PrismaClient, shop: string, token: string, text: string, files: File[] = [], videos: File[] = []): Promise<MessageResult> {
  const body = text.trim();
  if (!/^[a-f0-9]{48}$/.test(token)) return { errors: { form: "This link is not valid." } };
  // Photos or a video alone are a valid reply.
  if ((body || !(files.length + videos.length)) && checkBody(body)) return { errors: { body: checkBody(body) } };
  if (videos.length > 1) return { errors: { videos: "Attach one video." } };
  if (videos.some((file) => !looksLikeVideo(file) || !file.size || file.size > MAX_VIDEO_BYTES)) {
    return { errors: { videos: `Use a video (${VIDEO_FORMATS_LABEL}), up to 50 MB.` } };
  }
  if (files.length > MAX_REPLY_IMAGES) return { errors: { images: `Attach up to ${MAX_REPLY_IMAGES} images.` } };
  if (files.some((file) => !["image/jpeg", "image/png", "image/webp"].includes(file.type) || !file.size || file.size > MAX_IMAGE_BYTES)) {
    return { errors: { images: "Use JPG, PNG or WebP images, up to 10 MB each." } };
  }
  const images = await readImages(files);
  if ("error" in images) return { errors: { images: images.error } };
  const clips = await readVideos(videos);
  if ("error" in clips) return { errors: { videos: clips.error } };
  const ticket = await db.helpDeskTicket.findFirst({ where: { shop, accessToken: token } });
  if (!ticket) return { errors: { form: "This request could not be found." } };
  if (!customerCanReply(ticket)) return { errors: { form: "This request is closed. If you still need help, please send us a new request." } };
  // Photos only when staff asked for them (the page hides the field otherwise).
  if (files.length && !ticket.allowPhotos) return { errors: { images: "Photos can't be added to this request. Please send your message as text." } };
  if (videos.length && !ticket.allowVideos) return { errors: { videos: "Videos can't be added to this request. Please send your message as text." } };
  const sent = [files.length && `${files.length} image${files.length === 1 ? "" : "s"}`, videos.length && "a video"].filter(Boolean).join(" and ");
  const message = await db.helpDeskMessage.create({
    data: { ticketId: ticket.id, kind: "customer", author: ticket.name, body: body || `Sent ${sent}` },
  });
  const attachments = [...images.attachments, ...clips.attachments];
  if (attachments.length) {
    await db.helpDeskAttachment.createMany({ data: attachments.map((file) => ({ ...file, ticketId: ticket.id, messageId: message.id })) });
  }
  await db.helpDeskTicket.update({ where: { id: ticket.id }, data: { lastActivityAt: new Date(), unread: true } });
  if (ticket.status === "Waiting on customer" || ticket.status === "Resolved") await updateTickets(db, shop, [ticket.id], { status: "Open" }, ticket.name);
  return { errors: {}, messageId: message.id, ticketId: ticket.id };
}

// Staff open an order change on any ticket about an order, whatever the
// customer picked on the form (they may have asked in the chat, or ask again
// later): the ticket's edit, address or cancellation panel opens as Pending,
// and the change is made, logged and emailed to the customer from there.
export const modificationKinds = ["edit", "address", "cancel"] as const;
export type ModificationKind = typeof modificationKinds[number];
const MODIFICATION: Record<ModificationKind, { status: "editStatus" | "addressStatus" | "cancelStatus"; reset: Prisma.HelpDeskTicketUpdateInput; from: string[]; tag: string; event: string; busy: string }> = {
  edit: { status: "editStatus", reset: { editNote: "", editDecidedBy: "", editDecidedAt: null }, from: ["", "Updated", "Rejected"], tag: "order-edit", event: "Order change started by the team", busy: "An order change is already open on this ticket." },
  address: { status: "addressStatus", reset: { addressNote: "", addressDecidedBy: "", addressDecidedAt: null }, from: ["", "Updated", "Rejected"], tag: "address-change", event: "Shipping address change started by the team", busy: "An address change is already open on this ticket." },
  cancel: { status: "cancelStatus", reset: { cancelNote: "", cancelDecidedBy: "", cancelDecidedAt: null }, from: ["", "Rejected"], tag: "cancel", event: "Order cancellation started by the team", busy: "A cancellation is already open on this ticket, or the order is cancelled." },
};

export async function startModification(db: PrismaClient, shop: string, id: string, kind: string, author = "Staff"): Promise<{ errors: Record<string, string> }> {
  const plan = MODIFICATION[kind as ModificationKind];
  if (!plan) return { errors: { form: "Choose what to change on the order." } };
  const ticket = await db.helpDeskTicket.findFirst({ where: { id, shop } });
  if (!ticket) return { errors: { form: "This ticket no longer exists." } };
  let details: Record<string, string> = {};
  try { details = JSON.parse(ticket.details) as Record<string, string>; } catch { /* no details */ }
  if (!ticket.orderId && !details.orderNumber) return { errors: { form: "This ticket isn't linked to an order." } };
  const now = new Date();
  // Only from where it can start, so two agents can't open it at once.
  const { count } = await db.helpDeskTicket.updateMany({
    where: { id, shop, [plan.status]: { in: plan.from } },
    data: { [plan.status]: "Pending", ...plan.reset, tags: cleanTags(`${ticket.tags}, ${plan.tag}`), lastActivityAt: now } as Prisma.HelpDeskTicketUpdateManyMutationInput,
  });
  if (!count) return { errors: { form: plan.busy } };
  const name = author.trim().slice(0, 80) || "Staff";
  await db.helpDeskMessage.create({ data: { ticketId: id, kind: "event", author: name, body: plan.event } });
  if (ticket.status === "Open" || ticket.status === "Resolved") await updateTickets(db, shop, [id], { status: "In progress" }, name);
  return { errors: {} };
}

// "Clear chat" on the request page: the customer starts the chat afresh. Only
// their view is cleared. Nothing is deleted: the team still sees the whole
// conversation, with a note where it was cleared, and the request page shows
// what came after the note (CHAT_CLEARED).
export { asksToClearChat, CHAT_CLEARED };

export async function clearCustomerChat(db: PrismaClient, shop: string, token: string, now = new Date()): Promise<MessageResult> {
  if (!/^[a-f0-9]{48}$/.test(token)) return { errors: { form: "This link is not valid." } };
  const ticket = await db.helpDeskTicket.findFirst({ where: { shop, accessToken: token }, select: { id: true, name: true, status: true, channel: true } });
  if (!ticket) return { errors: { form: "This request could not be found." } };
  if (!customerCanReply(ticket)) return { errors: { form: "This request is closed. If you still need help, please send us a new request." } };
  // The assistant says so, in the store's wording (Settings › Help articles).
  const settings = await db.helpDeskSettings.findUnique({ where: { shop }, select: { assistantCopy: true } });
  const reply = withFirstName(readAssistantCopy(settings?.assistantCopy).chatCleared, ticket.name.trim().split(/\s+/)[0] ?? "");
  await db.helpDeskMessage.create({ data: { ticketId: ticket.id, kind: "event", author: ticket.name, body: CHAT_CLEARED, createdAt: now } });
  const message = await db.helpDeskMessage.create({ data: { ticketId: ticket.id, kind: "bot", author: "Assistant", body: reply, createdAt: new Date(now.getTime() + 1) } });
  return { errors: {}, messageId: message.id, ticketId: ticket.id };
}

// Permanently deletes the shop's tickets. Messages, images, image scans and
// queued emails go with them (cascading relations). Returns how many were deleted.
export async function deleteTickets(db: PrismaClient, shop: string, ids: string[]) {
  const { count } = await db.helpDeskTicket.deleteMany({ where: { shop, id: { in: ids.slice(0, 100) } } });
  return count;
}

// Privacy: a customer asked the store to erase their data (customers/redact).
// Removes every ticket opened with their email or Shopify customer ID.
export async function redactCustomer(db: PrismaClient, shop: string, customer: { email?: string | null; id?: string | number | null }) {
  const email = customer.email?.trim();
  const id = customer.id != null ? String(customer.id) : "";
  const or = [...(email ? [{ email }] : []), ...(/^\d+$/.test(id) ? [{ customerId: id }] : [])];
  if (!or.length) return 0;
  const { count } = await db.helpDeskTicket.deleteMany({ where: { shop, OR: or } });
  return count;
}

// Privacy: the store uninstalled the app 48 hours ago (shop/redact). Erases
// all Help Desk data held for it.
export async function purgeShop(db: PrismaClient, shop: string) {
  await db.$transaction([
    db.helpDeskTicket.deleteMany({ where: { shop } }),
    db.helpDeskFaq.deleteMany({ where: { shop } }),
    db.helpDeskBotQuestion.deleteMany({ where: { shop } }),
    db.helpDeskMacro.deleteMany({ where: { shop } }),
    db.helpDeskSettings.deleteMany({ where: { shop } }),
    db.helpDeskStaff.deleteMany({ where: { shop } }),
  ]);
}
