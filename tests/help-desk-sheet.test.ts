import { expect, it } from "vitest";
import { correctQuery, rankArticles, starterArticles } from "../app/services/help-desk-articles";
import { decide } from "../app/services/help-desk-assistant.server";
import sheet from "./fixtures/helpdesk-sheet.json";

// Real customer emails from the support team's helpdesk sheet (TechZion
// Data, Old and New Summary, without emails, names, order numbers or
// addresses), each with the kind of request the team filed it under. Most are
// long, several things at once: the chat assistant (without the AI) may ask
// back about them, but it must never answer with something that isn't about
// that kind of request, and the right answer should be the first it suggests.

const articles = starterArticles.map((article, index) => ({ ...article, id: String(index), source: "article" as const, url: "", image: "" }));
const best = (found: { score: number }[]) => Math.max(0, ...found.map((entry) => entry.score));

// The chat assistant's keyword matching, as keywordDecide does it, and what it ranked first.
function chat(text: string) {
  const fixed = correctQuery(text, articles);
  const rank = (query: string) => rankArticles(articles, query, 4).map(({ article, score, share, coverage }) => ({ answer: article, score, share, coverage }));
  const asWritten = rank(text);
  const corrected = fixed ? rank(fixed) : [];
  const useFixed = corrected.length > 0 && best(corrected) > best(asWritten) * 1.2;
  const ranked = useFixed ? corrected : asWritten;
  return { decision: decide(useFixed && fixed ? fixed : text, ranked), first: [...ranked].sort((a, b) => b.score - a.score)[0]?.answer.question ?? "" };
}

const q = (question: string) => { if (!articles.some((article) => article.question === question)) throw new Error(`No article: ${question}`); return question; };
const WHERE = q("Where is my order?"), DELIVERED = q("My tracking says delivered, but I don't have my package"), CONFIRM = q("I can't find my purchase confirmation");
const PARTIAL = q("Only part of my order arrived"), CANCEL = q("Can I cancel my order?"), EDIT = q("Can I change an item, colour or quantity on my order?");
const AFTERSHIP = q("Can I change or cancel my order after it has shipped?"), ADDRESS = q("Can I change my shipping address?"), LOST = q("My package is lost or the tracking hasn't moved");
const DELAYED = q("My order is delayed"), FAILED = q("The carrier couldn't deliver my package"), WRONGADDR = q("My order was delivered to the wrong address");
const TRACKCANCEL = q("My tracking says the shipment was cancelled"), SHIPTIME = q("How long does shipping take, and what does it cost?"), EXPEDITE = q("Can I get faster or expedited shipping?");
const INTL = q("Do you ship internationally?"), HAWAII = q("Do you ship to Hawaii, Alaska and U.S. territories?"), CUSTOMS = q("Will I pay customs, duties or taxes?");
const INTLPRE = q("Can I pre-order from outside the U.S.?"), FREESHIP = q("Do you offer free shipping?"), RETURN = q("What is your return policy?");
const EXCHANGE = q("I ordered the wrong model or colour. Can I exchange it?"), EXTRA = q("I ordered more than I need. Can I return the extra?"), NOFIT = q("It doesn't fit my slabs or cards. Can I return it?");
const REFUND = q("Where is my refund?"), EXPECTED = q("The product isn't what I expected"), MISTAKE = q("Can I return something I ordered by mistake?"), RETSHIP = q("Who pays for return shipping?");
const DAMAGED = q("My item arrived damaged or broken"), RISER = q("A riser arrived broken or the pins snapped"), MISSING = q("Something is missing from my order");
const WRONG = q("I received the wrong item, colour or risers"), SCRATCH = q("My case looks scratched, cloudy or not clear"), LID = q("The lid doesn't close properly or the latches don't line up");
const LOCK = q("The lock won't open or won't take the combination"), BOWING = q("The bottom of my case is bowing or not flat"), DEFECT = q("My product has a manufacturing defect or is damaged inside");
const WARRANTY = q("Is my case covered by warranty?"), COVER = q("What does the warranty cover?"), PARTS = q("Can I buy replacement parts like wheels, risers, lids or foam?");
const WHEEL = q("Can a wheel be replaced?"), CLAIM = q("What's the status of my warranty claim or request?"), UNHAPPY = q("I'm not happy with my product");
const FILM = q("How do I remove the protective film?"), RESETLOCK = q("How do I set or reset the lock combination?"), GIFT = q("Is the free gift included with my order?");
const NOTSHIPPED = q("My order hasn't shipped yet"), PREORDER = q("What happens with my pre-order?"), HOLD = q("Why is my order on hold?");
const DISCOUNT = q("My discount code isn't working"), FORGOT = q("I forgot to use my discount code"), PRICE = q("The price dropped after I ordered. Can I get the sale price?");
const PAYMENT = q("My payment didn't go through, or I was charged twice"), PROTECTION = q("How do I cancel shipping protection?"), ARMOR = q("What is ARMORSHIP® package protection?");
const TAXFREE = q("Can I buy tax-free with a resale certificate?"), WHOLESALE = q("Do you offer wholesale?"), MOQ = q("Is there a minimum order for wholesale?");

// The answers that are about each kind of request the team files.
const FITS: Record<string, string[]> = {
  price: [PRICE, FORGOT, PAYMENT, CANCEL, RETURN, REFUND],
  trackingCancelled: [TRACKCANCEL, WHERE, LOST, NOTSHIPPED, PAYMENT],
  discount: [DISCOUNT, FORGOT, HOLD],
  confirmation: [CONFIRM, PAYMENT],
  payment: [PAYMENT, CONFIRM],
  expedite: [EXPEDITE, SHIPTIME],
  cancel: [CANCEL, EDIT, AFTERSHIP, MISTAKE, EXCHANGE, FORGOT, PRICE, DELAYED, PROTECTION, ARMOR],
  edit: [EDIT, ADDRESS, CANCEL, AFTERSHIP, WRONGADDR, EXPEDITE],
  wrong: [WRONG, EXCHANGE, PARTIAL, MISSING, SCRATCH],
  missing: [MISSING, PARTIAL, DELIVERED, GIFT, LOST, WHERE, NOTSHIPPED, DELAYED, WRONG],
  damaged: [DAMAGED, RISER, SCRATCH, LID, LOCK, BOWING, DEFECT, WARRANTY, COVER, PARTS, WHEEL, CLAIM, EXPECTED, UNHAPPY, MISSING, WRONG, FILM, RESETLOCK],
  return: [RETURN, EXCHANGE, EXTRA, NOFIT, MISTAKE, RETSHIP, REFUND, EXPECTED, WRONG, DAMAGED, SCRATCH, TAXFREE, CANCEL, PRICE, UNHAPPY],
  international: [INTL, SHIPTIME, HAWAII, CUSTOMS, INTLPRE, FREESHIP],
  wrongAddress: [WRONGADDR, ADDRESS, DELIVERED],
  order: [WHERE, DELAYED, NOTSHIPPED, LOST, DELIVERED, PARTIAL, PREORDER, TRACKCANCEL, CONFIRM, FAILED, SHIPTIME, PROTECTION, ARMOR, WHOLESALE, MOQ, INTL, MISSING, GIFT],
};
// A shipping question can be about shipping abroad or an order on its way.
FITS.shipping = [...FITS.international, ...FITS.order];
// Product questions: anything about the products, parts, a fault, ideas or
// wholesale. ("Order Query" in the sheet is often a product question too.)
const PRODUCT_COLLECTIONS = ["Products & Care", "Warranty & Parts", "Feedback & Ideas", "Wholesale & Partners", "Damaged, Missing or Wrong Items"];
const aboutProducts = (question: string) => PRODUCT_COLLECTIONS.includes(articles.find((article) => article.question === question)?.collection ?? "") || question === GIFT;
const fits = (group: string, question: string) => group === "product" ? aboutProducts(question)
  : (FITS[group] ?? []).includes(question) || (group === "order" && aboutProducts(question));

const rows = sheet as [string, string][];

it("covers every kind of request in the sheet", () => {
  expect(rows.length).toBeGreaterThan(200);
  for (const [, group] of rows) expect(group === "product" || group in FITS, group).toBe(true);
});

it("never answers a real customer email with something about another kind of request", () => {
  const wrong: string[] = [];
  let answered = 0;
  for (const [text, group] of rows) {
    const { decision } = chat(text);
    if (decision.kind !== "answer") continue;
    answered++;
    if (!fits(group, decision.answer.question)) wrong.push(`[${group}] ${text.slice(0, 90)} -> ${decision.answer.question}`);
  }
  expect(wrong, wrong.join("\n")).toEqual([]);
  // The short and clear ones it answers on its own; the long ones it asks back about.
  expect(answered / rows.length).toBeGreaterThanOrEqual(0.33);
}, 120_000);

it("suggests an answer about the right kind of request first", () => {
  const misses: string[] = [];
  for (const [text, group] of rows) {
    const { first } = chat(text);
    if (!fits(group, first)) misses.push(`[${group}] ${text.slice(0, 90)} -> ${first || "nothing"}`);
  }
  expect(misses.length / rows.length, misses.join("\n")).toBeLessThanOrEqual(0.12);
}, 120_000);
