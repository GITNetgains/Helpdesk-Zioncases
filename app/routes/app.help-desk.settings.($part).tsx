import { useEffect, useState } from "react";
import type { LoaderFunctionArgs, ShouldRevalidateFunction } from "react-router";
import { Link, useFetcher, useFetchers, useLoaderData, useParams } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { countries, macroPlaceholders, MAX_MESSAGE_LENGTH, PROVINCES } from "../services/help-desk";
import { describeRate, parseDays, processingDays, rateTransit, shippingAnswer, type TransitSource } from "../services/help-desk-shipping";
import { adminContext, helpDeskAction, loadSettings } from "../services/help-desk-admin.server";
import { articleActions, articleCollections } from "../services/help-desk-articles";
import { ASSISTANT_COPY, ASSISTANT_COPY_FIELDS, MAX_ASSISTANT_COPY } from "../services/help-desk-assistant";
import { categoryDescription, categoryKeys, subcategoryItems, taxonomyLabel, taxonomyOptions, type Taxonomy, type TaxonomyItem, type TaxonomyKind } from "../services/help-desk-taxonomy";
import { IconTile, since, type Tone } from "../components/HelpDeskUi";
import { DAY, HelpDeskNavigation, useLiveRefresh, useResultToast } from "../components/help-desk/shared";
import { switchTheme, THEME_MODES, useThemeMode, type ThemeMode } from "../components/help-desk/theme";

// Help Desk settings: /app/help-desk/settings/:part, with every part and how
// it stands on the settings home (/app/help-desk/settings).
const SETTINGS_PARTS = ["overview", "email", "team", "storefront", "form", "assistant", "articles", "replies", "categories", "photos", "shipping", "shipstation", "appearance"];

export const loader = async ({ request }: LoaderFunctionArgs) => loadSettings(await adminContext(request));

export const action = helpDeskAction;

// Switching settings tabs must not reload saved values over unsaved edits.
export const shouldRevalidate: ShouldRevalidateFunction = ({ formMethod, currentUrl, nextUrl, defaultShouldRevalidate }) =>
  !formMethod && currentUrl.pathname !== nextUrl.pathname && currentUrl.search === nextUrl.search ? false : defaultShouldRevalidate;

type SettingsData = ReturnType<typeof useLoaderData<typeof loader>>;

// ---------- Settings ----------

type Macro = SettingsData["macros"][number];

// The store's own classification (Settings › Categories), from the page's data.
const useTaxonomy = () => useLoaderData<typeof loader>().taxonomy;

function MacroEditor({ macro, onDone }: { macro?: Macro; onDone?: () => void }) {
  const fetcher = useFetcher<typeof action>();
  const taxonomy = useTaxonomy();
  const [title, setTitle] = useState(macro?.title ?? "");
  const [body, setBody] = useState(macro?.body ?? "");
  const [category, setCategory] = useState(macro?.category ?? "");
  const [subcategory, setSubcategory] = useState(macro?.subcategory ?? "");
  useResultToast(fetcher, macro ? "Saved reply updated" : "Saved reply added");
  useEffect(() => {
    if (fetcher.state !== "idle" || !fetcher.data || Object.keys(fetcher.data.errors).length) return;
    if (!macro) { setTitle(""); setBody(""); setCategory(""); setSubcategory(""); }
    onDone?.();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fetcher.state, fetcher.data]);
  return <s-stack gap="base">
    <s-text-field label="Name" value={title} maxLength={80} error={fetcher.data?.errors.title} onInput={(event) => setTitle(event.currentTarget.value ?? "")} />
    <s-grid gridTemplateColumns="repeat(auto-fit, minmax(220px, 1fr))" gap="base">
      <s-select label="Use for" value={category} details={category ? `Suggested first on ${taxonomyLabel(taxonomy, "category", category)} tickets.` : "Offered on every ticket."}
        onChange={(event) => { setCategory(event.currentTarget.value ?? ""); setSubcategory(""); }}>
        <s-option value="">Any ticket (general reply)</s-option>
        {taxonomyOptions(taxonomy.categories, category).map(({ value, label }) => <s-option key={value} value={value}>{label}</s-option>)}
      </s-select>
      {category && <s-select label="Sub-category" value={subcategory} details="Optional. Pick one to suggest it only for that issue."
        onChange={(event) => setSubcategory(event.currentTarget.value ?? "")}>
        <s-option value="">Whole category</s-option>
        {taxonomyOptions(subcategoryItems(taxonomy, category), subcategory).map(({ value, label }) => <s-option key={value} value={value}>{label}</s-option>)}
      </s-select>}
    </s-grid>
    <s-text-area label="Reply" rows={6} value={body} maxLength={MAX_MESSAGE_LENGTH} error={fetcher.data?.errors.body}
      details={`Placeholders: ${macroPlaceholders.map(([key]) => `{{ ${key} }}`).join(", ")}`} onInput={(event) => setBody(event.currentTarget.value ?? "")} />
    <s-stack direction="inline" gap="small-200">
      <s-button variant="primary" loading={fetcher.state !== "idle"} disabled={!title.trim() || !body.trim()}
        onClick={() => void fetcher.submit({ intent: "macro-save", id: macro?.id ?? "", title, body, category, subcategory }, { method: "post" })}>{macro ? "Save" : "Add saved reply"}</s-button>
      {onDone && <s-button variant="tertiary" onClick={onDone}>Cancel</s-button>}
    </s-stack>
  </s-stack>;
}

// General replies first, then categories in the taxonomy's order.
function groupsByCategory(macros: Macro[], taxonomy: Taxonomy) {
  return ["General", ...categoryKeys(taxonomy, true)]
    .map((group) => [group, macros.filter((macro) => (macro.category || "General") === group)] as const)
    .filter(([, list]) => list.length);
}

function SavedReplies({ macros }: { macros: SettingsData["macros"] }) {
  const [editing, setEditing] = useState("");
  const [adding, setAdding] = useState(macros.length === 0);
  const remove = useFetcher<typeof action>();
  const taxonomy = useTaxonomy();
  useResultToast(remove, "Saved reply deleted");
  return <s-section heading="Saved replies">
    <s-stack gap="base">
      <s-paragraph color="subdued">Give each reply the category it answers. On a ticket, replies for its category are suggested first, above the general ones. These placeholders fill in by themselves: {macroPlaceholders.map(([key]) => `{{ ${key} }}`).join(", ")}.</s-paragraph>
      {groupsByCategory(macros, taxonomy).map(([group, list]) => <s-stack key={group} gap="small-200">
      <s-stack direction="inline" gap="small-200" alignItems="center">
        <s-heading>{group === "General" ? group : taxonomyLabel(taxonomy, "category", group)}</s-heading>
        <s-badge>{list.length}</s-badge>
      </s-stack>
      {group !== "General" && <s-text color="subdued">{categoryDescription(taxonomy, group)}</s-text>}
      {list.map((macro) => editing === macro.id
        ? <s-box key={macro.id} border="base" borderRadius="base" padding="base"><MacroEditor macro={macro} onDone={() => setEditing("")} /></s-box>
        : <s-box key={macro.id} border="base" borderRadius="base" padding="base">
          <s-stack direction="inline" gap="base" alignItems="center" justifyContent="space-between">
            <s-stack gap="none">
              <s-stack direction="inline" gap="small-200" alignItems="center">
                <s-text type="strong">{macro.title}</s-text>
                {macro.subcategory && <s-badge tone="info">{taxonomyLabel(taxonomy, "subcategory", macro.subcategory, macro.category)}</s-badge>}
              </s-stack>
              <s-text color="subdued">{macro.body.replace(/\s+/g, " ").slice(0, 110)}{macro.body.length > 110 ? "..." : ""}</s-text>
            </s-stack>
            <s-stack direction="inline" gap="small-100">
              <s-button variant="tertiary" icon="edit" accessibilityLabel={`Edit ${macro.title}`} onClick={() => setEditing(macro.id)} />
              <s-button variant="tertiary" tone="critical" icon="delete" accessibilityLabel={`Delete ${macro.title}`} disabled={remove.state !== "idle"}
                onClick={() => void remove.submit({ intent: "macro-delete", id: macro.id }, { method: "post" })} />
            </s-stack>
          </s-stack>
        </s-box>)}
      </s-stack>)}
      {adding ? <s-box border="base" borderRadius="base" padding="base" background="subdued">
        <s-stack gap="base">
          <s-heading>New saved reply</s-heading>
          <MacroEditor onDone={() => setAdding(false)} />
        </s-stack>
      </s-box> : <s-stack direction="inline"><s-button icon="plus" onClick={() => setAdding(true)}>Add saved reply</s-button></s-stack>}
    </s-stack>
  </s-section>;
}

// ---------- Help articles ----------

type HelpArticle = SettingsData["articles"][number];
type Draft = { question: string; answer?: string };

function ArticleEditor({ article, draft, onDone }: { article?: HelpArticle; draft?: Draft; onDone?: () => void }) {
  const fetcher = useFetcher<typeof action>();
  const [question, setQuestion] = useState(article?.question ?? draft?.question ?? "");
  const [answer, setAnswer] = useState(article?.answer ?? draft?.answer ?? "");
  const [keywords, setKeywords] = useState(article?.keywords ?? "");
  const [collection, setCollection] = useState(article?.collection ?? articleCollections[0]);
  const [button, setButton] = useState(article?.action ?? "");
  useResultToast(fetcher, article ? "Answer updated" : "Question and answer added");
  useEffect(() => {
    if (fetcher.state !== "idle" || !fetcher.data || Object.keys(fetcher.data.errors).length) return;
    if (!article) { setQuestion(""); setAnswer(""); setKeywords(""); setButton(""); }
    onDone?.();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fetcher.state, fetcher.data]);
  return <s-stack gap="base">
    <s-text-field label="Question" value={question} maxLength={200} error={fetcher.data?.errors.question}
      details="Write it the way a customer would ask it." onInput={(event) => setQuestion(event.currentTarget.value ?? "")} />
    <s-text-area label="Answer" rows={7} value={answer} maxLength={5000} error={fetcher.data?.errors.answer}
      details="Shown in full when a customer opens it. Start a line with - for a bullet point." onInput={(event) => setAnswer(event.currentTarget.value ?? "")} />
    <s-text-field label="Words customers use" value={keywords} maxLength={1000} error={fetcher.data?.errors.keywords}
      details="Comma-separated, in customers' own words, typos and all (for example: says delivered, never got it, ups). They help the search find this article."
      onInput={(event) => setKeywords(event.currentTarget.value ?? "")} />
    <s-grid gridTemplateColumns="repeat(auto-fit, minmax(240px, 1fr))" gap="base">
      <s-select label="Collection" value={collection} onChange={(event) => setCollection(event.currentTarget.value ?? articleCollections[0])}>
        {articleCollections.map((name) => <s-option key={name} value={name}>{name}</s-option>)}
      </s-select>
      <s-select label="Button under the answer" value={button} details="Opens this request on the form, for when the answer isn't enough."
        onChange={(event) => setButton(event.currentTarget.value ?? "")}>
        <s-option value="">No button</s-option>
        {articleActions.map((value) => <s-option key={value} value={value}>{value}</s-option>)}
      </s-select>
    </s-grid>
    <s-stack direction="inline" gap="small-200">
      <s-button variant="primary" loading={fetcher.state !== "idle"} disabled={!question.trim() || !answer.trim()}
        onClick={() => void fetcher.submit({ intent: "article-save", id: article?.id ?? "", question, answer, keywords, collection, action: button }, { method: "post" })}>{article ? "Save" : "Add question & answer"}</s-button>
      {onDone && <s-button variant="tertiary" onClick={onDone}>Cancel</s-button>}
    </s-stack>
  </s-stack>;
}

const ANSWER_SOURCES = { policies: "Store policies", pages: "Online store pages", products: "Products" } as const;

// The chat assistant on customers' request pages: on or off, and its wording.
function AssistantSettings({ assistant }: { assistant: SettingsData["assistant"] }) {
  const fetcher = useFetcher<typeof action>();
  const [enabled, setEnabled] = useState(assistant.enabled);
  const [copy, setCopy] = useState<Record<string, string>>(assistant.copy);
  useEffect(() => { setEnabled(assistant.enabled); setCopy(assistant.copy); }, [assistant]);
  useResultToast(fetcher, "Chat assistant saved");
  return <>
    {assistant.ai
      ? <s-banner tone="success" heading="AI understanding is on">The assistant reads each message the way a person would (any wording, typos, other languages) and answers only from your articles, policies, pages, shipping settings and products. If Claude can&apos;t be reached, keyword matching answers instead.</s-banner>
      : <s-banner tone="info" heading="Answering with keyword matching">The assistant matches customers&apos; words to your articles. For answers that understand any wording, add an ANTHROPIC_API_KEY to the app server&apos;s environment and restart it.</s-banner>}
    <s-section heading="How it works">
      <s-unordered-list>
        <s-list-item>A customer writes on their request page: the assistant answers straight away, with the steps on the form when they ask how.</s-list-item>
        <s-list-item>Not sure what they mean? It asks back and suggests the closest answers. It never guesses.</s-list-item>
        <s-list-item>The chat only comes to your team when the customer asks for a person: you&apos;re emailed, and it shows in Waiting for a person.</s-list-item>
      </s-unordered-list>
    </s-section>
  <s-section heading="Assistant and wording">
    <s-stack gap="base">
      <s-switch label="Answer customers' questions on their request page" checked={enabled} onChange={(event) => setEnabled(event.currentTarget.checked ?? false)}
        details="Off: every message goes straight to your team, as before." />
      {ASSISTANT_COPY_FIELDS.map((field) => <s-text-area key={field.key} label={field.label} rows={2} maxLength={MAX_ASSISTANT_COPY} value={copy[field.key] ?? ""}
        details={field.details || undefined} error={fetcher.data?.errors[field.key]} disabled={!enabled}
        onInput={(event) => setCopy((current) => ({ ...current, [field.key]: event.currentTarget.value ?? "" }))} />)}
      <s-stack direction="inline" gap="small-200">
        <s-button variant="primary" loading={fetcher.state !== "idle"} onClick={() => void fetcher.submit({ intent: "assistant-settings", enabled: String(enabled), ...copy }, { method: "post" })}>Save chat assistant</s-button>
        <s-button variant="tertiary" onClick={() => setCopy({ ...ASSISTANT_COPY })}>Use the default wording</s-button>
      </s-stack>
    </s-stack>
  </s-section>
  </>;
}

function HelpArticles({ screen }: { screen: SettingsData }) {
  const { articles, unanswered, answerSources } = screen;
  const [editing, setEditing] = useState("");
  const [adding, setAdding] = useState<Draft | null>(null);
  const [filter, setFilter] = useState("");
  const remove = useFetcher<typeof action>();
  const restore = useFetcher<typeof action>();
  const refresh = useFetcher<typeof action>();
  useResultToast(remove, "Article deleted");
  useResultToast(restore, (result) => result.notice || "Done");
  useResultToast(refresh, "Your policies, pages and products will be read again on the next search");
  const words = filter.trim().toLowerCase();
  const shown = words ? articles.filter((article) => `${article.question} ${article.keywords} ${article.answer}`.toLowerCase().includes(words)) : articles;
  const groups = [...articleCollections, ""].map((name) => [name, shown.filter((article) => (article.collection || "") === name)] as const).filter(([, list]) => list.length);
  const missingScope = (error: string | null) => Boolean(error && /access|scope|denied|permission/i.test(error));
  return <>
    <s-section heading="How it works">
      <s-paragraph color="subdued">Customers search at the top of your storefront form. They see your articles first, then matching parts of your store policies, online store pages and products, read straight from Shopify. Each article can end with a button that opens the right request, so if the answer isn&apos;t enough they&apos;re one click from the right form.</s-paragraph>
    </s-section>

    {unanswered.length > 0 && <s-section heading="Searches nothing answered (last 30 days)">
      <s-stack gap="small-200">
        <s-text color="subdued">What customers looked for and didn&apos;t find. Write an article for the ones that keep coming up.</s-text>
        {unanswered.map((search) => <s-box key={search.question} border="base" borderRadius="base" padding="small-200">
          <s-stack direction="inline" gap="base" alignItems="center" justifyContent="space-between">
            <s-stack direction="inline" gap="small-200" alignItems="center">
              <s-text>&ldquo;{search.question}&rdquo;</s-text>
              {search.count > 1 && <s-badge>{search.count} times</s-badge>}
            </s-stack>
            <s-button variant="tertiary" icon="plus" onClick={() => { setAdding({ question: search.question }); setEditing(""); }}>Write an answer</s-button>
          </s-stack>
        </s-box>)}
      </s-stack>
    </s-section>}

    {adding && <s-section heading="New question & answer">
      <ArticleEditor key={adding.question} draft={adding} onDone={() => setAdding(null)} />
    </s-section>}

    <s-section heading="Questions & answers">
      <s-stack gap="base">
        <s-grid gridTemplateColumns="1fr auto auto" gap="small-200" alignItems="center">
          <s-search-field label="Find an article" labelAccessibilityVisibility="exclusive" placeholder="Find an article" value={filter} onInput={(event) => setFilter(event.currentTarget.value ?? "")} />
          <s-button variant="primary" icon="plus" disabled={Boolean(adding)} onClick={() => setAdding({ question: "" })}>Add question &amp; answer</s-button>
          <s-button variant="tertiary" loading={restore.state !== "idle"} onClick={() => void restore.submit({ intent: "article-restore" }, { method: "post" })}>Restore starter articles</s-button>
        </s-grid>
        {!shown.length && <s-text color="subdued">{articles.length ? "No articles match." : "No articles yet. Add one, or restore the starter set."}</s-text>}
        {groups.map(([name, list]) => <s-stack key={name || "none"} gap="small-200">
          <s-stack direction="inline" gap="small-200" alignItems="center">
            <s-heading>{name || "No collection"}</s-heading>
            <s-badge>{list.length}</s-badge>
          </s-stack>
          {list.map((article) => editing === article.id
            ? <s-box key={article.id} border="base" borderRadius="base" padding="base"><ArticleEditor article={article} onDone={() => setEditing("")} /></s-box>
            : <s-box key={article.id} border="base" borderRadius="base" padding="base">
              <s-stack direction="inline" gap="base" alignItems="center" justifyContent="space-between">
                <s-stack gap="none">
                  <s-stack direction="inline" gap="small-200" alignItems="center">
                    <s-text type="strong">{article.question}</s-text>
                    {article.action && <s-badge tone="info">{article.action}</s-badge>}
                  </s-stack>
                  <s-text color="subdued">{article.answer.replace(/\s+/g, " ").slice(0, 120)}{article.answer.length > 120 ? "..." : ""}</s-text>
                  {(article.helpful > 0 || article.notHelpful > 0) && <s-text color="subdued">Helpful: {article.helpful} yes · {article.notHelpful} no</s-text>}
                </s-stack>
                <s-stack direction="inline" gap="small-100">
                  <s-button variant="tertiary" icon="edit" accessibilityLabel={`Edit ${article.question}`} onClick={() => setEditing(article.id)} />
                  <s-button variant="tertiary" tone="critical" icon="delete" accessibilityLabel={`Delete ${article.question}`} disabled={remove.state !== "idle"}
                    onClick={() => void remove.submit({ intent: "article-delete", id: article.id }, { method: "post" })} />
                </s-stack>
              </s-stack>
            </s-box>)}
        </s-stack>)}
      </s-stack>
    </s-section>

    <s-section heading="From Shopify">
      <s-stack gap="base">
        <s-text color="subdued">Read from your store every 30 minutes, so edits in Shopify show up in the search on their own.</s-text>
        {(Object.keys(ANSWER_SOURCES) as (keyof typeof ANSWER_SOURCES)[]).map((key) => {
          const source = answerSources[key];
          return <s-stack key={key} direction="inline" gap="small-200" alignItems="center">
            <s-text type="strong">{ANSWER_SOURCES[key]}</s-text>
            {source.error
              ? <s-badge tone="warning">{missingScope(source.error) ? "Needs your approval" : "Couldn't be read"}</s-badge>
              : <s-badge tone="success">{`${source.count} ${key === "products" ? "products" : "sections"} searchable`}</s-badge>}
          </s-stack>;
        })}
        <s-stack gap="small-100">
          <s-text type="strong">Live answers from your settings</s-text>
          <s-text color="subdued">{answerSources.facts.length
            ? `${answerSources.facts.join(" · ")}. Built from your Shopify shipping settings, Shipping times and store email, so they change when those do.`
            : "None yet: they come from your Shopify shipping zones, the Shipping times tab and your store's contact email."}</s-text>
        </s-stack>
        {(["policies", "pages"] as const).some((key) => missingScope(answerSources[key].error)) && <s-banner tone="warning" heading="Approve access to your policies and pages">
          Open the app from Shopify admin and approve the updated permissions, so customers&apos; searches can include your store policies and pages.
        </s-banner>}
        <s-stack direction="inline">
          <s-button loading={refresh.state !== "idle"} onClick={() => void refresh.submit({ intent: "answers-refresh" }, { method: "post" })}>Read again now</s-button>
        </s-stack>
      </s-stack>
    </s-section>
  </>;
}

const DETECTOR_MODE_LABELS: Record<string, { label: string; details: string }> = {
  always: { label: "Every photo the free checks can't settle (recommended)", details: "Layers 1-4 (Content Credentials, watermarks, metadata, known-image match) run first and free; any photo they can't settle goes to your AI detector." },
  suspicious: { label: "Skip clear camera originals", details: "Saves checks: photos with intact, consistent camera data aren't sent. Everything else the free checks can't settle is." },
  manual: { label: "Only when I click \"Check with AI detector\"", details: "No checks are used automatically." },
};

function AiSettings({ ai }: { ai: SettingsData["ai"] }) {
  const fetcher = useFetcher<typeof action>();
  const shopify = useAppBridge();
  const [values, setValues] = useState({ enabled: ai.enabled, mode: ai.mode, provider: ai.provider, sightengineUser: ai.sightengineUser, sightengineSecret: "", truthscanKey: "" });
  useEffect(() => {
    if (fetcher.state !== "idle" || !fetcher.data) return;
    if (Object.keys(fetcher.data.errors).length) shopify.toast.show(Object.values(fetcher.data.errors)[0], { isError: true });
    else {
      shopify.toast.show(fetcher.data.notice || "AI photo check saved", { isError: Boolean(fetcher.data.notice) });
      setValues((current) => ({ ...current, sightengineSecret: "", truthscanKey: "" }));
    }
  }, [fetcher.state, fetcher.data, shopify]);
  const set = (key: keyof typeof values, value: string | boolean) => setValues((current) => ({ ...current, [key]: value }));
  const truthscan = values.provider === "truthscan";
  const connected = truthscan ? ai.hasTruthscanKey : Boolean(ai.sightengineUser && ai.hasSightengineSecret);
  return <s-section heading="AI photo check">
    <s-stack gap="base">
      <s-paragraph color="subdued">
        Every photo customers send is checked for signs it was made with AI or reused from another request: Content Credentials, AI watermarks
        (including Gemini&apos;s), generator metadata, duplicate photos and signs of editing. These checks are free. Photos they can&apos;t settle can also go
        to a dedicated AI-image detector on your own account.
      </s-paragraph>
      <s-switch label="Check customer photos" checked={values.enabled} onChange={(event) => set("enabled", event.currentTarget.checked ?? false)} />
      <s-select label="AI detector" value={values.provider} disabled={!values.enabled} onChange={(event) => set("provider", event.currentTarget.value || "sightengine")}>
        <s-option value="sightengine">Sightengine (free plan: 2,000 checks a month)</s-option>
        <s-option value="truthscan">TruthScan (the engine behind ZeroGPT; free plan: 25 a month)</s-option>
      </s-select>
      {truthscan ? (
        <s-password-field label="TruthScan API key" value={values.truthscanKey} disabled={!values.enabled} autocomplete="off"
          placeholder={ai.hasTruthscanKey ? "Saved. Enter a new key to replace it" : "Paste your API key"}
          error={fetcher.data?.errors.credentials} onInput={(event) => set("truthscanKey", event.currentTarget.value ?? "")} />
      ) : <>
        <s-text-field label="Sightengine API user" value={values.sightengineUser} disabled={!values.enabled} autocomplete="off" onInput={(event) => set("sightengineUser", event.currentTarget.value ?? "")} />
        <s-password-field label="Sightengine API secret" value={values.sightengineSecret} disabled={!values.enabled} autocomplete="off"
          placeholder={ai.hasSightengineSecret ? "Saved. Enter a new secret to replace it" : "Paste your API secret"}
          error={fetcher.data?.errors.credentials} onInput={(event) => set("sightengineSecret", event.currentTarget.value ?? "")} />
      </>}
      <s-text color="subdued">{connected ? "Detector connected. Keys are checked with the provider when you save." : "Without a key the free checks still run; photos they can't settle show as \"Can't confirm\"."}</s-text>
      <s-select label="When to use the AI detector" value={values.mode} disabled={!values.enabled}
        details={DETECTOR_MODE_LABELS[values.mode]?.details} onChange={(event) => set("mode", event.currentTarget.value || "always")}>
        {Object.entries(DETECTOR_MODE_LABELS).map(([value, { label }]) => <s-option key={value} value={value}>{label}</s-option>)}
      </s-select>
      <s-stack direction="inline">
        <s-button variant="primary" loading={fetcher.state !== "idle"}
          onClick={() => void fetcher.submit({ intent: "ai-settings", ...Object.fromEntries(Object.entries(values).map(([key, value]) => [key, String(value)])) }, { method: "post" })}>Save AI photo check</s-button>
      </s-stack>
    </s-stack>
  </s-section>;
}

// ShipStation: address changes are checked for shipping labels bought there,
// and the new address is set on the ShipStation order too.
function ShipStationSettings({ shipStation }: { shipStation: SettingsData["shipStation"] }) {
  const fetcher = useFetcher<typeof action>();
  const shopify = useAppBridge();
  const [values, setValues] = useState({ key: "", secret: "", storeId: shipStation.storeId });
  useEffect(() => setValues((current) => ({ ...current, storeId: shipStation.storeId })), [shipStation.storeId]);
  useEffect(() => {
    if (fetcher.state !== "idle" || !fetcher.data) return;
    if (Object.keys(fetcher.data.errors).length) shopify.toast.show(Object.values(fetcher.data.errors)[0], { isError: true });
    else {
      shopify.toast.show(fetcher.data.notice || "ShipStation saved");
      setValues((current) => ({ ...current, key: "", secret: "" }));
    }
  }, [fetcher.state, fetcher.data, shopify]);
  const set = (key: keyof typeof values, value: string) => setValues((current) => ({ ...current, [key]: value }));
  const busy = fetcher.state !== "idle";
  const disconnecting = busy && fetcher.formData?.get("disconnect") === "true";
  return <s-section heading="ShipStation connection">
    <s-stack gap="base">
      <s-paragraph color="subdued">
        Before your team changes an order&apos;s shipping address, the ticket checks whether a label has already been bought in ShipStation. A label for the
        old address has to be voided there first. Once the address is updated in Shopify, it&apos;s also set on the ShipStation order, so the next label goes to the new address.
      </s-paragraph>
      <s-paragraph color="subdued">
        Use the V1 API keys from ShipStation › Settings › Account › API Settings. Only the ShipStation account owner can create them.
      </s-paragraph>
      {shipStation.hasKeys && !shipStation.keysWork && <s-banner tone="critical" heading="ShipStation no longer accepts the saved keys">Enter a new API key and secret.</s-banner>}
      <s-password-field label="API key" value={values.key} autocomplete="off" error={fetcher.data?.errors.credentials}
        placeholder={shipStation.hasKeys ? "Saved. Enter a new key to replace it" : "Paste your API key"} onInput={(event) => set("key", event.currentTarget.value ?? "")} />
      <s-password-field label="API secret" value={values.secret} autocomplete="off"
        placeholder={shipStation.hasKeys ? "Saved. Enter a new secret to replace it" : "Paste your API secret"} onInput={(event) => set("secret", event.currentTarget.value ?? "")} />
      {shipStation.stores.length > 0 && <s-select label="ShipStation store with this shop's orders" value={values.storeId}
        details="One ShipStation account can hold several stores, and a test store may import the same orders. Choose the one your warehouse ships from."
        onChange={(event) => set("storeId", event.currentTarget.value ?? "")}>
        <s-option value="">Select a store</s-option>
        {shipStation.stores.map((store) => <s-option key={store.id} value={store.id}>{store.name} ({store.marketplace})</s-option>)}
      </s-select>}
      {shipStation.hasKeys && !shipStation.reachable && shipStation.keysWork && <s-text color="subdued">ShipStation couldn&apos;t be reached to list its stores. Reload to try again.</s-text>}
      <s-stack direction="inline" gap="small-200">
        <s-button variant="primary" loading={busy && !disconnecting} disabled={busy || (!shipStation.hasKeys && !(values.key && values.secret))}
          onClick={() => void fetcher.submit({ intent: "shipstation-settings", ...values }, { method: "post" })}>{shipStation.hasKeys ? "Save" : "Connect ShipStation"}</s-button>
        {shipStation.hasKeys && <s-button tone="critical" loading={disconnecting} disabled={busy}
          onClick={() => void fetcher.submit({ intent: "shipstation-settings", disconnect: "true" }, { method: "post" })}>Disconnect</s-button>}
      </s-stack>
    </s-stack>
  </s-section>;
}

// Live international shipping rates: on International Shipping, once the
// customer picks products and enters their address, ShipStation's carriers
// price the products' weight (from Shopify) plus the packaging to that address.
function ShipStationRatesSettings({ shipStation }: { shipStation: SettingsData["shipStation"] }) {
  const fetcher = useFetcher<typeof action>();
  const shopify = useAppBridge();
  const saved = shipStation.rates;
  const initial = () => ({
    enabled: saved.enabled, carriers: saved.carriers, fromPostalCode: saved.fromPostalCode, fromCountry: saved.fromCountry || shipStation.home,
    packagingOz: String(saved.packagingOz), markupPercent: String(saved.markupPercent), markupFlat: String(saved.markupFlat), currency: saved.currency,
  });
  const [values, setValues] = useState(initial);
  useEffect(() => {
    if (fetcher.state !== "idle" || !fetcher.data) return;
    if (Object.keys(fetcher.data.errors).length) shopify.toast.show(Object.values(fetcher.data.errors)[0], { isError: true });
    else shopify.toast.show(fetcher.data.notice || "Saved");
  }, [fetcher.state, fetcher.data, shopify]);
  const set = <K extends keyof ReturnType<typeof initial>>(key: K, value: ReturnType<typeof initial>[K]) => setValues((current) => ({ ...current, [key]: value }));
  const errors = fetcher.data?.errors ?? {};
  const connected = shipStation.hasKeys && shipStation.keysWork;
  const toggleCarrier = (code: string, on: boolean) => set("carriers", on ? [...new Set([...values.carriers, code])] : values.carriers.filter((entry) => entry !== code));
  return <s-section heading="International shipping rates">
    <s-stack gap="base">
      <s-paragraph color="subdued">
        On International Shipping, once a customer picks the products and enters their address, they can see what each carrier charges, before they send the
        request. The weight is each product&apos;s weight in Shopify times the quantity, plus your packaging. A product with no weight in Shopify isn&apos;t priced online.
      </s-paragraph>
      {!connected && <s-banner tone="info" heading="Connect ShipStation first">Save your ShipStation API key and secret above. Until then the form works as before: your team replies with shipping costs.</s-banner>}
      <s-checkbox label="Show live shipping rates on International Shipping" checked={values.enabled} disabled={!connected} error={errors.enabled}
        onChange={(event) => set("enabled", event.currentTarget.checked)} />
      {connected && <s-stack gap="small-200">
        <s-text type="strong">Carriers to quote</s-text>
        {shipStation.carriers.length
          ? shipStation.carriers.map((carrier) => <s-checkbox key={carrier.code} label={carrier.name} checked={values.carriers.includes(carrier.code)}
            onChange={(event) => toggleCarrier(carrier.code, event.currentTarget.checked)} />)
          : <s-text color="subdued">ShipStation couldn&apos;t be reached to list your carriers. Reload to try again.</s-text>}
        {errors.carriers && <s-text tone="critical">{errors.carriers}</s-text>}
      </s-stack>}
      <s-grid gridTemplateColumns="1fr 1fr" gap="base">
        <s-text-field label="Warehouse postal code" value={values.fromPostalCode} error={errors.fromPostalCode} placeholder="e.g. 90210"
          onInput={(event) => set("fromPostalCode", event.currentTarget.value ?? "")} />
        <s-text-field label="Warehouse country" value={values.fromCountry} error={errors.fromCountry} details="Two-letter code, like US" maxLength={2}
          onInput={(event) => set("fromCountry", (event.currentTarget.value ?? "").toUpperCase())} />
        <s-number-field label="Packaging weight (oz)" value={values.packagingOz} error={errors.packagingOz} min={0} max={1600} step={0.5}
          details="The box and padding, added to every shipment." onInput={(event) => set("packagingOz", event.currentTarget.value ?? "")} />
        <s-text-field label="Currency" value={values.currency} error={errors.currency} details="Your ShipStation account's currency" maxLength={3}
          onInput={(event) => set("currency", (event.currentTarget.value ?? "").toUpperCase())} />
        <s-number-field label="Markup (%)" value={values.markupPercent} error={errors.markupPercent} min={0} max={500} step={1}
          details="Added to each carrier's price." onInput={(event) => set("markupPercent", event.currentTarget.value ?? "")} />
        <s-number-field label="Handling fee" value={values.markupFlat} error={errors.markupFlat} min={0} max={10000} step={0.5}
          details="A flat amount added to every rate." onInput={(event) => set("markupFlat", event.currentTarget.value ?? "")} />
      </s-grid>
      <s-stack direction="inline" gap="small-200">
        <s-button variant="primary" loading={fetcher.state !== "idle"} disabled={fetcher.state !== "idle"}
          onClick={() => void fetcher.submit({ intent: "shipstation-rates", ...values, enabled: String(values.enabled), carriers: values.carriers.join(",") }, { method: "post" })}>Save</s-button>
      </s-stack>
    </s-stack>
  </s-section>;
}

// Google Places key: address suggestions on the storefront form, like checkout.
function AddressSuggestions({ enabled }: { enabled: boolean }) {
  const fetcher = useFetcher<typeof action>();
  const [key, setKey] = useState("");
  useResultToast(fetcher, (result) => result.notice || "Saved");
  useEffect(() => { if (fetcher.state === "idle" && fetcher.data && !Object.keys(fetcher.data.errors).length) setKey(""); }, [fetcher.state, fetcher.data]);
  const busy = fetcher.state !== "idle";
  const removing = busy && fetcher.formData?.get("remove") === "true";
  return <s-section heading="Address suggestions">
    <s-stack gap="base">
      <s-paragraph color="subdued">
        When customers type a street address (to change an order&apos;s address, or to check shipping), addresses in their country are suggested as they type,
        like at checkout. Picking one fills in the city, state and ZIP code. It uses Google Places, the same service as Shopify&apos;s checkout, on your own Google account.
      </s-paragraph>
      <s-unordered-list>
        <s-list-item>In Google Cloud Console, create or open a project with billing turned on.</s-list-item>
        <s-list-item>Turn on <s-text type="strong">Places API (New)</s-text>, then create an API key under APIs &amp; Services › Credentials.</s-list-item>
        <s-list-item>Restrict the key to Places API (New). Don&apos;t restrict it to websites: the app calls Google from its server.</s-list-item>
      </s-unordered-list>
      <s-password-field label="Google API key" value={key} autocomplete="off" error={fetcher.data?.errors.placesKey}
        placeholder={enabled ? "Saved. Enter a new key to replace it" : "Paste your API key"} onInput={(event) => setKey(event.currentTarget.value ?? "")} />
      <s-text color="subdued">{enabled ? "Using Google, like checkout." : "Using OpenStreetMap (free, no key). Add a Google key for checkout-quality addresses."} The key is checked with Google when you save, and never shown on your store.</s-text>
      <s-stack direction="inline" gap="small-200">
        <s-button variant="primary" loading={busy && !removing} disabled={busy || !key.trim()}
          onClick={() => void fetcher.submit({ intent: "places-settings", key }, { method: "post" })}>{enabled ? "Replace key" : "Use Google"}</s-button>
        {enabled && <s-button tone="critical" loading={removing} disabled={busy}
          onClick={() => void fetcher.submit({ intent: "places-settings", remove: "true" }, { method: "post" })}>Remove key</s-button>}
      </s-stack>
    </s-stack>
  </s-section>;
}

// Shopify staff who have opened the Help Desk, each one assignable or not.
function StaffList({ staff, me }: { staff: SettingsData["staff"]; me: string }) {
  const fetcher = useFetcher<typeof action>();
  useResultToast(fetcher, "Team updated");
  return <s-section heading="Shopify staff">
    <s-stack gap="base">
      <s-paragraph color="subdued">
        Everyone with access to your Shopify admin is added here the first time they open the Help Desk, so you can assign tickets to them.
        Replies are sent as the person who is signed in. Ask a staff member to open Apps → Zion App → Help Desk once to add them.
      </s-paragraph>
      {staff.length === 0 ? <s-paragraph>No staff yet. They appear here after opening the Help Desk.</s-paragraph>
        : staff.map((member) => (
          <s-box key={member.id} border="base" borderRadius="base" padding="base">
            <s-stack direction="inline" gap="base" alignItems="center" justifyContent="space-between">
              <s-stack direction="inline" gap="small-200" alignItems="center">
                <s-avatar initials={member.name.slice(0, 2).toUpperCase()} alt={member.name} size="small" />
                <s-stack gap="none">
                  <s-stack direction="inline" gap="small-100" alignItems="center">
                    <s-text type="strong">{member.name}</s-text>
                    {member.name === me && <s-badge tone="info">You</s-badge>}
                    {member.accountOwner && <s-badge>Store owner</s-badge>}
                    {member.hidden && <s-badge tone="neutral">Not assignable</s-badge>}
                  </s-stack>
                  <s-text color="subdued">{[member.email, `last opened ${since(member.lastSeenAt)}`].filter(Boolean).join(" · ")}</s-text>
                </s-stack>
              </s-stack>
              <s-switch label="Can be assigned tickets" labelAccessibilityVisibility="exclusive" checked={!member.hidden} disabled={fetcher.state !== "idle"}
                onChange={(event) => void fetcher.submit({ intent: "staff-visibility", id: member.id, hidden: String(!event.currentTarget.checked) }, { method: "post" })} />
            </s-stack>
          </s-box>
        ))}
    </s-stack>
  </s-section>;
}

// The top of each settings tab: what it's for and how it stands right now.
type SettingsIcon = Parameters<typeof IconTile>[0]["icon"];
type StatusTone = "success" | "warning" | "info" | "neutral";
function SettingsIntro({ icon, tone, title, description, status, statusTone }: {
  icon: SettingsIcon; tone: Tone; title: string; description: string; status: string; statusTone: StatusTone;
}) {
  return <s-section>
    <div style={{ display: "flex", flexWrap: "wrap", gap: 16, alignItems: "center", justifyContent: "space-between" }}>
      <div style={{ display: "flex", gap: 14, alignItems: "center", flex: "1 1 320px", minWidth: 0 }}>
        <IconTile icon={icon} tone={tone} size={46} />
        <s-stack gap="small-100">
          <s-heading>{title}</s-heading>
          <s-text color="subdued">{description}</s-text>
        </s-stack>
      </div>
      <s-badge tone={statusTone}>{status}</s-badge>
    </div>
  </s-section>;
}

const THEME_LABELS: Record<ThemeMode, { label: string; details: string }> = {
  auto: { label: "Auto", details: "Follows your computer: light by day, dark when your system is in dark mode." },
  light: { label: "Light", details: "Always light." },
  dark: { label: "Dark", details: "Always dark. Easier on the eyes in a dim room or late shift." },
};

// Light or dark admin. Saved in this browser only, so each person picks their own.
function AppearanceSettings() {
  const { mode, dark } = useThemeMode();
  return <>
    <SettingsIntro icon="settings" tone="navy" title="Appearance" description="Light or dark Help Desk screens. Only changes this browser, so everyone on the team can choose their own."
      status={dark ? "Dark now" : "Light now"} statusTone="info" />
    <s-section heading="Theme">
      <s-choice-list label="Colour scheme" name="theme" values={[mode]}
        onChange={(event) => { const next = event.currentTarget.values?.[0]; if (THEME_MODES.includes(next as ThemeMode)) switchTheme(next as ThemeMode); }}>
        {THEME_MODES.map((value) => <s-choice key={value} value={value} selected={mode === value}>{THEME_LABELS[value].label}<s-text slot="details">{THEME_LABELS[value].details}</s-text></s-choice>)}
      </s-choice-list>
    </s-section>
    <s-section heading="Good to know">
      <s-unordered-list>
        <s-list-item>The change applies straight away on every Help Desk page and in your other open tabs. There&apos;s nothing to save.</s-list-item>
        <s-list-item>The Shopify admin around the app keeps its own look. Only the Help Desk screens change.</s-list-item>
        <s-list-item>Customer emails, the storefront form and the customer&apos;s chat page aren&apos;t affected.</s-list-item>
      </s-unordered-list>
    </s-section>
  </>;
}

// One item of the store's classification: its name (and description or team),
// on or off, its place in the list, and delete for the ones the team added.
// Renaming never changes a ticket: tickets keep the item, shown by its new name.
function TaxonomyRow({ item, kind, description, team, first, last }: {
  item: TaxonomyItem; kind: TaxonomyKind; description?: string; team?: string; first: boolean; last: boolean;
}) {
  const save = useFetcher<typeof action>();
  const other = useFetcher<typeof action>();
  const [label, setLabel] = useState(item.label);
  const [about, setAbout] = useState(description ?? "");
  const [owner, setOwner] = useState(team ?? "");
  useEffect(() => { setLabel(item.label); setAbout(description ?? ""); setOwner(team ?? ""); }, [item.label, description, team]);
  useResultToast(save, "Saved");
  useResultToast(other, "Updated");
  const dirty = label !== item.label || (description !== undefined && about !== description) || (team !== undefined && owner !== team);
  const busy = save.state !== "idle" || other.state !== "idle";
  const errors = save.data?.errors ?? {};
  const act = (data: Record<string, string>) => void other.submit({ id: item.id, ...data }, { method: "post" });
  return <s-stack gap="small-200">
    <s-grid gridTemplateColumns={team !== undefined ? "minmax(0, 2fr) minmax(0, 1.2fr) auto" : "minmax(0, 1fr) auto"} gap="small-300" alignItems="end">
      <s-text-field label={kind === "category" ? "Category" : kind === "subcategory" ? "Sub-category" : kind === "rootCause" ? "Root cause" : "Resolution"}
        labelAccessibilityVisibility={kind === "category" ? "visible" : "exclusive"} value={label} maxLength={60} error={errors.label}
        onInput={(event) => setLabel(event.currentTarget.value ?? "")} />
      {team !== undefined && <s-text-field label="Team that can fix it" labelAccessibilityVisibility="exclusive" placeholder="Team" value={owner} maxLength={60} error={errors.team}
        onInput={(event) => setOwner(event.currentTarget.value ?? "")} />}
      <s-stack direction="inline" gap="small-100" alignItems="center">
        <s-switch label="On" labelAccessibilityVisibility="exclusive" checked={item.enabled} disabled={busy}
          onChange={(event) => act({ intent: "taxonomy-update", enabled: String(event.currentTarget.checked ?? false) })} />
        <s-button variant="tertiary" icon="arrow-up" accessibilityLabel="Move up" disabled={busy || first} onClick={() => act({ intent: "taxonomy-move", direction: "up" })} />
        <s-button variant="tertiary" icon="arrow-down" accessibilityLabel="Move down" disabled={busy || last} onClick={() => act({ intent: "taxonomy-move", direction: "down" })} />
        {!item.starter && <s-button variant="tertiary" tone="critical" icon="delete" accessibilityLabel="Delete" disabled={busy}
          onClick={() => act({ intent: "taxonomy-delete" })} />}
      </s-stack>
    </s-grid>
    {description !== undefined && <s-text-area label="What it covers" rows={2} value={about} maxLength={300} error={errors.description}
      onInput={(event) => setAbout(event.currentTarget.value ?? "")} />}
    {dirty && <s-stack direction="inline" gap="small-200">
      <s-button variant="primary" loading={save.state !== "idle"} disabled={!label.trim()}
        onClick={() => void save.submit({ intent: "taxonomy-update", id: item.id, label, ...(description !== undefined ? { description: about } : {}), ...(team !== undefined ? { team: owner } : {}) }, { method: "post" })}>Save</s-button>
      <s-button variant="tertiary" onClick={() => { setLabel(item.label); setAbout(description ?? ""); setOwner(team ?? ""); }}>Cancel</s-button>
    </s-stack>}
    {!item.enabled && <s-text color="subdued">Turned off: not offered on tickets any more. Tickets that have it keep it.</s-text>}
  </s-stack>;
}

// Adds the team's own category, sub-category, root cause or resolution.
function TaxonomyAdd({ kind, parent = "", withTeam = false, label: title }: { kind: TaxonomyKind; parent?: string; withTeam?: boolean; label: string }) {
  const fetcher = useFetcher<typeof action>();
  const [label, setLabel] = useState("");
  const [team, setTeam] = useState("");
  useResultToast(fetcher, "Added");
  useEffect(() => {
    if (fetcher.state === "idle" && fetcher.data && !Object.keys(fetcher.data.errors).length) { setLabel(""); setTeam(""); }
  }, [fetcher.state, fetcher.data]);
  const errors = fetcher.data?.errors ?? {};
  return <s-grid gridTemplateColumns={withTeam ? "minmax(0, 2fr) minmax(0, 1.2fr) auto" : "minmax(0, 1fr) auto"} gap="small-300" alignItems="end">
    <s-text-field label={title} value={label} maxLength={60} error={errors.label ?? errors.form} onInput={(event) => setLabel(event.currentTarget.value ?? "")} />
    {withTeam && <s-text-field label="Team that can fix it" value={team} maxLength={60} error={errors.team} onInput={(event) => setTeam(event.currentTarget.value ?? "")} />}
    <s-button loading={fetcher.state !== "idle"} disabled={!label.trim() || (withTeam && !team.trim())}
      onClick={() => void fetcher.submit({ intent: "taxonomy-add", kind, parent, label, team }, { method: "post" })}>Add</s-button>
  </s-grid>;
}

// How the team classifies tickets, and the store's own lists to edit: what
// each category means, which team owns each root cause, and what to record
// when a ticket is resolved. All of it is kept in the database.
function CategoriesGuide() {
  const taxonomy = useTaxonomy();
  const on = (items: TaxonomyItem[]) => items.filter((item) => item.enabled).length;
  return <>
    <SettingsIntro icon="flag" tone="navy" title="Categories" description="Every ticket gets a category, a sub-category, a root cause and a resolution. That turns support into product insight: which problems are most common, why they happen and who can prevent them. Rename, add, reorder or turn off any of them here."
      status={`${on(taxonomy.categories)} categories`} statusTone="success" />

    <s-section heading="How it works">
      <ol style={{ margin: 0, paddingLeft: 20, display: "grid", gap: 10 }}>
        <li><s-text><b>The customer picks a topic and an issue</b> on the storefront form, like &ldquo;Missing Items › Missing Risers&rdquo;. That sets the category and sub-category directly.</s-text></li>
        <li><s-text><b>The app sets the category and sub-category</b> from what they chose and wrote. A customer who picks Product issue › Risers and writes &ldquo;one riser came broken&rdquo; becomes Product Damage › Broken risers.</s-text></li>
        <li><s-text><b>You check it</b> in the Classification panel on the ticket, and add the <b>root cause</b> once you know why it happened.</s-text></li>
        <li><s-text><b>When you resolve the ticket</b>, record the <b>resolution</b>: refund, replacement, instructions sent and so on.</s-text></li>
        <li><s-text><b>The overview adds it all up</b>: top issues, root causes and which team can fix them.</s-text></li>
      </ol>
    </s-section>

    <s-section heading="Categories and sub-categories">
      <s-stack gap="base">
        <s-text color="subdued">Pick the category for what the problem <i>is</i>, not what the customer asked for. A broken case they want refunded is Product Damage, with Refund as the resolution. Renaming one keeps every ticket that has it; turning one off stops it being offered.</s-text>
        {taxonomy.categories.map((category, index) => <s-box key={category.id} border="base" borderRadius="base" padding="base">
          <s-stack gap="base">
            <TaxonomyRow item={category} kind="category" description={category.description} first={index === 0} last={index === taxonomy.categories.length - 1} />
            <s-stack gap="small-200">
              <s-text type="strong">Sub-categories</s-text>
              {category.subcategories.map((sub, subIndex) => <TaxonomyRow key={sub.id} item={sub} kind="subcategory" first={subIndex === 0} last={subIndex === category.subcategories.length - 1} />)}
              <TaxonomyAdd kind="subcategory" parent={category.key} label="Add a sub-category" />
            </s-stack>
            <s-link href={`/app/help-desk?view=all&category=${encodeURIComponent(category.key)}`}>See tickets</s-link>
          </s-stack>
        </s-box>)}
        <TaxonomyAdd kind="category" label="Add a category" />
      </s-stack>
    </s-section>

    <s-section heading="Root causes: who can fix it">
      <s-stack gap="base">
        <s-text color="subdued">The root cause is <i>why</i> it happened. Each one belongs to the team that can stop it happening again, so the overview can tell them what to fix.</s-text>
        {taxonomy.rootCauses.map((cause, index) => <TaxonomyRow key={cause.id} item={cause} kind="rootCause" team={cause.team} first={index === 0} last={index === taxonomy.rootCauses.length - 1} />)}
        <TaxonomyAdd kind="rootCause" withTeam label="Add a root cause" />
      </s-stack>
    </s-section>

    <s-section heading="Resolutions">
      <s-stack gap="base">
        <s-text color="subdued">What you did for the customer. Record one on every resolved ticket; the overview shows your refund, replacement and store credit rates.</s-text>
        {taxonomy.resolutions.map((resolution, index) => <TaxonomyRow key={resolution.id} item={resolution} kind="resolution" first={index === 0} last={index === taxonomy.resolutions.length - 1} />)}
        <TaxonomyAdd kind="resolution" label="Add a resolution" />
      </s-stack>
    </s-section>

    <s-section heading="Examples">
      <s-table>
        <s-table-header-row>
          <s-table-header listSlot="primary">Customer says</s-table-header>
          <s-table-header>Category › Sub-category</s-table-header>
          <s-table-header>Root cause</s-table-header>
          <s-table-header>Resolution</s-table-header>
        </s-table-header-row>
        <s-table-body>
          {[
            ["Horizontal display case arrived without risers", "Missing Parts › Risers missing", "Item not packed (warehouse)", "Replacement part"],
            ["Upon peeling the wrappers there seem to be scratches", "Manufacturing Defect › Scratches", "Manufacturing or QC defect", "Replacement"],
            ["Free sling bag is missing from my order", "Missing Parts › Free gift missing", "Free gift not added", "Replacement part"],
            ["During our flight one of the wheels fell off", "Manufacturing Defect › Wheel or handle failed", "Design weakness (lid, lock, wheels)", "Replacement"],
            ["Red instead of black display case", "Wrong Item Received › Wrong colour or variant", "Wrong item or variant packed", "Exchange"],
            ["Does the XL work with graded guards?", "Product Compatibility › Graded guards fit", "Product page unclear (size or fit)", "Recommended the right product"],
            ["Ordered on Oct 7, no updates", "Shipping & Delivery › Track My Order", "Fulfilment delay or backorder", "Tracking shared"],
          ].map(([says, category, cause, resolution]) => <s-table-row key={says}>
            <s-table-cell>&ldquo;{says}&rdquo;</s-table-cell>
            <s-table-cell>{category}</s-table-cell>
            <s-table-cell>{cause}</s-table-cell>
            <s-table-cell>{resolution}</s-table-cell>
          </s-table-row>)}
        </s-table-body>
      </s-table>
    </s-section>
  </>;
}

type FormRowData = SettingsData["formRows"][number];

// One piece of the storefront form's wording: what it says (and its
// description or placeholder), on or off, its place in the list, and delete
// for the store's own. Renaming changes only what customers read: the request
// is still filed under the same category.
function FormItemRow({ row, title, about, extra, toggle = true, first, last }: {
  row: FormRowData; title: string; about?: string; extra?: string; toggle?: boolean; first: boolean; last: boolean;
}) {
  const save = useFetcher<typeof action>();
  const other = useFetcher<typeof action>();
  const [label, setLabel] = useState(row.label);
  const [description, setDescription] = useState(row.description);
  const [placeholder, setPlaceholder] = useState(row.extra);
  useEffect(() => { setLabel(row.label); setDescription(row.description); setPlaceholder(row.extra); }, [row.label, row.description, row.extra]);
  useResultToast(save, "Saved");
  useResultToast(other, "Updated");
  const textOnly = row.kind === "formText";
  const dirty = (!textOnly && label !== row.label) || (about !== undefined && description !== row.description) || (extra !== undefined && placeholder !== row.extra);
  const busy = save.state !== "idle" || other.state !== "idle";
  const errors = { ...(other.data?.errors ?? {}), ...(save.data?.errors ?? {}) };
  const act = (data: Record<string, string>) => void other.submit({ id: row.id, ...data }, { method: "post" });
  const reset = () => { setLabel(row.label); setDescription(row.description); setPlaceholder(row.extra); };
  return <s-stack gap="small-200">
    <s-grid gridTemplateColumns={textOnly ? "minmax(0, 1fr)" : "minmax(0, 1fr) auto"} gap="small-300" alignItems="end">
      {!textOnly && <s-text-field label={title} value={label} maxLength={80} error={errors.label}
        onInput={(event) => setLabel(event.currentTarget.value ?? "")} />}
      {!textOnly && <s-stack direction="inline" gap="small-100" alignItems="center">
        {toggle && <s-switch label="Offered" labelAccessibilityVisibility="exclusive" checked={row.enabled} disabled={busy}
          onChange={(event) => act({ intent: "form-update", enabled: String(event.currentTarget.checked ?? false) })} />}
        <s-button variant="tertiary" icon="arrow-up" accessibilityLabel="Move up" disabled={busy || first} onClick={() => act({ intent: "form-move", direction: "up" })} />
        <s-button variant="tertiary" icon="arrow-down" accessibilityLabel="Move down" disabled={busy || last} onClick={() => act({ intent: "form-move", direction: "down" })} />
        {!row.starter && <s-button variant="tertiary" tone="critical" icon="delete" accessibilityLabel="Delete" disabled={busy}
          onClick={() => act({ intent: "form-delete" })} />}
      </s-stack>}
    </s-grid>
    {about !== undefined && <s-text-area label={about} rows={2} value={description} maxLength={300} error={errors.description}
      onInput={(event) => setDescription(event.currentTarget.value ?? "")} />}
    {extra !== undefined && <s-text-field label={extra} value={placeholder} maxLength={300} error={errors.extra}
      onInput={(event) => setPlaceholder(event.currentTarget.value ?? "")} />}
    {dirty && <s-stack direction="inline" gap="small-200">
      <s-button variant="primary" loading={save.state !== "idle"} disabled={!textOnly && !label.trim()}
        onClick={() => void save.submit({ intent: "form-update", id: row.id, ...(textOnly ? {} : { label }), ...(about !== undefined ? { description } : {}), ...(extra !== undefined ? { extra: placeholder } : {}) }, { method: "post" })}>Save</s-button>
      <s-button variant="tertiary" onClick={reset}>Cancel</s-button>
    </s-stack>}
    {errors.form && <s-text tone="critical">{errors.form}</s-text>}
    {!row.enabled && <s-text color="subdued">Turned off: customers don&rsquo;t see it on the form.</s-text>}
  </s-stack>;
}

// Adds the store's own cancel reason or place of purchase.
function FormItemAdd({ kind, label: title }: { kind: string; label: string }) {
  const fetcher = useFetcher<typeof action>();
  const [label, setLabel] = useState("");
  useResultToast(fetcher, "Added");
  useEffect(() => {
    if (fetcher.state === "idle" && fetcher.data && !Object.keys(fetcher.data.errors).length) setLabel("");
  }, [fetcher.state, fetcher.data]);
  const errors = fetcher.data?.errors ?? {};
  return <s-grid gridTemplateColumns="minmax(0, 1fr) auto" gap="small-300" alignItems="end">
    <s-text-field label={title} value={label} maxLength={80} error={errors.label ?? errors.form} onInput={(event) => setLabel(event.currentTarget.value ?? "")} />
    <s-button loading={fetcher.state !== "idle"} disabled={!label.trim()}
      onClick={() => void fetcher.submit({ intent: "form-add", kind, label }, { method: "post" })}>Add</s-button>
  </s-grid>;
}

// A list of rows, each with its place in it.
function FormItemList({ rows, title, about, extra, toggle }: { rows: FormRowData[]; title: string; about?: string; extra?: string; toggle?: boolean }) {
  return <>{rows.map((row, index) => <FormItemRow key={row.id} row={row} title={title} about={about} extra={extra} toggle={toggle} first={index === 0} last={index === rows.length - 1} />)}</>;
}

// Settings › Form options: everything the storefront form says, kept in the
// database. What each choice does (the questions it asks, the category it
// files the request under) stays the same; the store changes the wording,
// which choices are offered and their order.
function FormOptions({ rows }: { rows: FormRowData[] }) {
  const of = (kind: string, parent?: string) => rows.filter((row) => row.kind === kind && (parent === undefined || row.parent === parent));
  const topics = of("formGroup");
  const kinds = of("formKind");
  const text = of("formText");
  const offered = of("formOption").filter((row) => row.enabled).length;
  return <>
    <SettingsIntro icon="store" tone="red" title="Form options" description="Everything customers read on the storefront form: the topics, their options, the reasons and the lists to pick from. Reword, reorder or turn off any of them. Each choice still asks the same questions and files the request under the same category."
      status={`${topics.filter((row) => row.enabled).length} topics, ${offered} options`} statusTone="success" />

    <s-section heading="Topics and their options">
      <s-stack gap="base">
        <s-text color="subdued">&ldquo;How can we help?&rdquo; offers these topics, and each topic its options. An option&rsquo;s description shows once it&rsquo;s picked; its example shows in the box where customers describe the problem. A topic with every option turned off isn&rsquo;t shown.</s-text>
        {topics.map((topic, index) => <s-box key={topic.id} border="base" borderRadius="base" padding="base">
          <s-stack gap="base">
            <FormItemRow row={topic} title="Topic" about="Hint under the topic" first={index === 0} last={index === topics.length - 1} />
            <s-stack gap="base">
              <s-text type="strong">Options</s-text>
              <FormItemList rows={of("formOption", topic.key)} title="Option" about="Description" extra="Example in the details box" />
            </s-stack>
          </s-stack>
        </s-box>)}
      </s-stack>
    </s-section>

    <s-section heading="What happened? (product issues)">
      <s-stack gap="base">
        <s-text color="subdued">Damaged, wrong or poor-quality items ask what happened, then what exactly is wrong (any number ticked). The request is filed under the first one ticked.</s-text>
        {kinds.map((kind, index) => <s-box key={kind.id} border="base" borderRadius="base" padding="base">
          <s-stack gap="base">
            <FormItemRow row={kind} title="Choice" about="Hint" toggle={false} first={index === 0} last={index === kinds.length - 1} />
            {of("formDetail", kind.key).length > 0 && <s-stack gap="small-200">
              <s-text type="strong">What&rsquo;s wrong</s-text>
              <FormItemList rows={of("formDetail", kind.key)} title="Detail" />
            </s-stack>}
          </s-stack>
        </s-box>)}
      </s-stack>
    </s-section>

    <s-section heading="Reasons for a return">
      <s-stack gap="base">
        <s-text color="subdued">&ldquo;Why are you returning it?&rdquo; on an exchange or refund. Each reason files the return under its own sub-category; &ldquo;Something else&rdquo; is always offered.</s-text>
        <FormItemList rows={of("formReason")} title="Reason" />
      </s-stack>
    </s-section>

    <s-section heading="Reasons for cancelling">
      <s-stack gap="base">
        <s-text color="subdued">Asked when a customer cancels an order, on the form and in the chat. &ldquo;Other&rdquo; asks them to explain.</s-text>
        <FormItemList rows={of("cancelReason")} title="Reason" />
        <FormItemAdd kind="cancelReason" label="Add a reason" />
      </s-stack>
    </s-section>

    <s-section heading="Where they bought it">
      <s-stack gap="base">
        <s-text color="subdued">Asked on a warranty claim when the order isn&rsquo;t found.</s-text>
        <FormItemList rows={of("purchasePlace")} title="Place" />
        <FormItemAdd kind="purchasePlace" label="Add a place" />
      </s-stack>
    </s-section>

    {text.length > 0 && <s-section heading="Refund timing">
      <s-stack gap="base">
        <s-text color="subdued">Shown before a refund request is sent, and on the customer&rsquo;s request page.</s-text>
        <FormItemList rows={text} title="Refund timing" about="Refund timing" />
      </s-stack>
    </s-section>}
  </>;
}

// Shipping Times on the storefront form: the store's own Shopify zones and
// rates, with the transit days Shopify doesn't store for custom rates.
const SOURCE_LABELS: Record<TransitSource, string> = {
  setting: "Set here", rate: "From the rate's name in Shopify", unknown: "Not set: customers see \"Shown at checkout\"",
};
const dayText = (range: [number, number]) => `${range[0] === range[1] ? range[0] : range.join("-")} business day${range[1] === 1 ? "" : "s"}`;

function ShippingTimes({ shipping }: { shipping: SettingsData["shipping"] }) {
  const fetcher = useFetcher<typeof action>();
  const [processing, setProcessing] = useState(shipping.times.processing);
  const [rates, setRates] = useState(shipping.times.rates);
  const [note, setNote] = useState(shipping.times.note);
  const [country, setCountry] = useState(shipping.setup?.home || "US");
  const [province, setProvince] = useState("");
  useResultToast(fetcher, "Shipping times saved");
  const { setup } = shipping;
  const current = { processing, rates, note };
  const shopifyProcessing = processingDays({ processing: "", rates: {}, note: "" }, setup?.processingTime);
  // Each rate once, with the zones it's offered in.
  const rateList = [...(setup?.zones ?? []).flatMap((zone) => zone.rates.map((rate) => ({ rate, zone: zone.name })))
    .reduce((map, { rate, zone }) => {
      const entry = map.get(rate.name) ?? { rate, zones: [] as string[] };
      if (!entry.zones.includes(zone)) entry.zones.push(zone);
      return map.set(rate.name, entry);
    }, new Map<string, { rate: NonNullable<typeof setup>["zones"][number]["rates"][number]; zones: string[] }>()).values()];
  const preview = setup ? shippingAnswer(setup, current, country, province) : null;
  const day = (value: string) => new Intl.DateTimeFormat("en", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(value));
  const dates = (range: [string, string]) => range[0] === range[1] ? day(range[0]) : `${day(range[0])} – ${day(range[1])}`;
  const invalid = (processing.trim() && !parseDays(processing)) || Object.values(rates).some((days) => days.trim() && !parseDays(days));

  return <>
    <SettingsIntro icon="clock" tone="amber" title="Shipping times" description="What customers see when they pick Orders › Shipping Times: your shipping options for their country, prices and expected delivery dates."
      status={!shipping.access ? "Permission needed" : setup ? `${rateList.length} ${rateList.length === 1 ? "rate" : "rates"} from Shopify` : "Shopify unavailable"}
      statusTone={!shipping.access ? "warning" : setup ? "success" : "warning"} />
    {!shipping.access && <s-banner tone="warning" heading="Allow the app to read your shipping settings">
      Shipping times use the shipping rates in Settings › Shipping and delivery (or in Settings › Markets, once your store uses market-driven shipping). Open the app again from Shopify admin and approve the new &ldquo;shipping&rdquo; and &ldquo;markets&rdquo; permissions when Shopify asks. Until then, customers can still send a question.
    </s-banner>}
    {shipping.access && !setup && <s-banner tone="warning">Shopify couldn&apos;t be reached just now. Reload the page to try again.</s-banner>}

    <s-section heading="Processing time">
      <s-stack gap="base">
        <s-text-field label="Business days to pack and ship an order" value={processing} maxLength={10}
          placeholder={shopifyProcessing.days ? shopifyProcessing.days.join("-") : "e.g. 1-2"}
          details={shopifyProcessing.days ? `Leave blank to use your Shopify processing time (${dayText(shopifyProcessing.days)}). Use a range like 1-2.`
            : "Not set in Shopify (Settings › Shipping and delivery › Processing time). Until it's set here or there, customers see no delivery dates."}
          error={processing.trim() && !parseDays(processing) ? "Enter business days like 1-2." : fetcher.data?.errors.processing}
          onInput={(event) => setProcessing(event.currentTarget.value ?? "")} />
      </s-stack>
    </s-section>

    <s-section heading="Delivery time for each rate">
      <s-stack gap="base">
        <s-paragraph color="subdued">
          Prices always come live from Shopify. Shopify doesn&apos;t store how long a custom rate takes, so set the business days in transit for each one;
          rates named like &ldquo;Standard (3-5 business days)&rdquo; are read from their name. Without a time, customers see the price and &ldquo;Shown at checkout&rdquo;.
          Rates with the same name share a time. To add or change rates themselves,
          use <s-link href="shopify://admin/settings/shipping" target="_blank">Shopify&apos;s shipping settings</s-link>.
        </s-paragraph>
        {setup && !rateList.length && <s-text>No shipping rates found in Shopify yet.</s-text>}
        {rateList.map(({ rate, zones }) => {
          const transit = rateTransit(rate.name, rate.description, current);
          const { price, condition } = describeRate(rate);
          const value = rates[rate.name] ?? "";
          const auto = rateTransit(rate.name, rate.description, { processing: "", rates: {}, note: "" });
          return <s-box key={rate.name} border="base" borderRadius="base" padding="base">
            <s-grid gridTemplateColumns="repeat(auto-fit, minmax(220px, 1fr))" gap="base" alignItems="center">
              <s-stack gap="small-100">
                <s-stack direction="inline" gap="small-200" alignItems="center">
                  <s-text type="strong">{rate.name}</s-text>
                  <s-badge tone={transit.source === "unknown" ? "warning" : "success"}>{transit.days ? dayText(transit.days) : "No time set"}</s-badge>
                </s-stack>
                <s-text color="subdued">{[price, condition].filter(Boolean).join(" · ")}</s-text>
                <s-text color="subdued">Zones: {zones.join(", ")}</s-text>
              </s-stack>
              <s-text-field label={`Days in transit for ${rate.name}`} value={value} maxLength={10} placeholder={auto.days ? auto.days.join("-") : "e.g. 3-5"}
                details={SOURCE_LABELS[transit.source]} error={value.trim() && !parseDays(value) ? "Enter days like 3-5." : undefined}
                onInput={(event) => { const next = event.currentTarget.value ?? ""; setRates((all) => ({ ...all, [rate.name]: next })); }} />
            </s-grid>
          </s-box>;
        })}
      </s-stack>
    </s-section>

    <s-section heading="Note for customers">
      <s-text-area label="Shown under the shipping options" rows={3} value={note} maxLength={500}
        placeholder="For example: orders placed after 2 pm Eastern ship the next business day. We don't ship on public holidays."
        error={fetcher.data?.errors.note} onInput={(event) => setNote(event.currentTarget.value ?? "")} />
    </s-section>

    {preview && <s-section heading="Preview">
      <s-stack gap="base">
        <s-grid gridTemplateColumns="repeat(auto-fit, minmax(220px, 1fr))" gap="base">
          <s-select label="Customer ships to" value={country} onChange={(event) => { setCountry(event.currentTarget.value || "US"); setProvince(""); }}>
            {countries.map((entry) => <s-option key={entry.code} value={entry.code}>{entry.name}</s-option>)}
          </s-select>
          {PROVINCES[country] && <s-select label="State or province" value={province} onChange={(event) => setProvince(event.currentTarget.value ?? "")}>
            <s-option value="">Any</s-option>
            {PROVINCES[country].map(([code, name]) => <s-option key={code} value={code}>{name}</s-option>)}
          </s-select>}
        </s-grid>
        {!preview.ships ? <s-banner tone="warning">No shipping zone covers {preview.countryName}, so customers there are told you don&apos;t ship to them yet.</s-banner> : <>
          {preview.processing && preview.shipsBy ? <s-text>Orders ship within {dayText(preview.processing)}: an order placed today leaves by {dates(preview.shipsBy)}.</s-text>
            : <s-text color="subdued">No processing time set, so no delivery dates are shown.</s-text>}
          <s-table>
            <s-table-header-row>
              <s-table-header listSlot="primary">Rate</s-table-header>
              <s-table-header>Price</s-table-header>
              <s-table-header>In transit</s-table-header>
              <s-table-header>Arrives (ordered today)</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {preview.rates.map((rate) => <s-table-row key={`${rate.name}|${rate.price}|${rate.condition}`}>
                <s-table-cell>{rate.name}</s-table-cell>
                <s-table-cell>{[rate.price, rate.condition].filter(Boolean).join(" · ")}</s-table-cell>
                <s-table-cell>{rate.days ? dayText(rate.days) : "Not set"}</s-table-cell>
                <s-table-cell>{rate.arrives ? dates(rate.arrives) : "Shown at checkout"}</s-table-cell>
              </s-table-row>)}
            </s-table-body>
          </s-table>
          {note.trim() && <s-text color="subdued">{note.trim()}</s-text>}
        </>}
      </s-stack>
    </s-section>}

    <s-stack direction="inline">
      <s-button variant="primary" loading={fetcher.state !== "idle"} disabled={Boolean(invalid)}
        onClick={() => void fetcher.submit({ intent: "shipping-times", processing, note, rates: JSON.stringify(rates) }, { method: "post" })}>Save shipping times</s-button>
    </s-stack>
  </>;
}

// One settings part: where it lives, what it's for and how it stands now.
type SettingsPart = { id: string; label: string; icon: SettingsIcon; tone: Tone; description: string; status: string; statusTone: StatusTone };
const PART_GROUPS = [
  { label: "Customer experience", parts: ["storefront", "form", "assistant", "articles", "replies"] },
  { label: "Team and alerts", parts: ["email", "team"] },
  { label: "Orders and shipping", parts: ["shipping", "shipstation", "categories"] },
  { label: "Security and display", parts: ["photos", "appearance"] },
];
const DOT: Record<StatusTone, string> = { success: "#29a36a", warning: "#e0a100", info: "#4c6fff", neutral: "#9aa1ad" };
const partHref = (id: string) => `/app/help-desk/settings/${id}`;

// Settings home: every part, grouped, with what needs doing first.
function SettingsHome({ parts }: { parts: SettingsPart[] }) {
  const byId = new Map(parts.map((item) => [item.id, item]));
  const todo = parts.filter((item) => item.statusTone === "warning");
  return <>
    <s-section>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 16, alignItems: "center", justifyContent: "space-between" }}>
        <div style={{ display: "flex", gap: 14, alignItems: "center", flex: "1 1 320px", minWidth: 0 }}>
          <IconTile icon="settings" tone="navy" size={46} />
          <s-stack gap="small-100">
            <s-heading>All settings</s-heading>
            <s-text color="subdued">Everything the Help Desk does for your customers and your team, and how each part stands right now.</s-text>
          </s-stack>
        </div>
        <s-badge tone={todo.length ? "warning" : "success"}>{todo.length ? `${todo.length} to finish` : "All set"}</s-badge>
      </div>
    </s-section>
    {PART_GROUPS.map((group) => <s-section key={group.label} heading={group.label}>
      <div className="hd-settings-cards">
        {group.parts.map((id) => byId.get(id)).filter((item): item is SettingsPart => Boolean(item)).map((item) =>
          <Link key={item.id} to={partHref(item.id)} className="hd-settings-card">
            <IconTile icon={item.icon} tone={item.tone} size={40} />
            <span className="hd-settings-card-copy">
              <strong>{item.label}</strong>
              <span>{item.description}</span>
              <em><i aria-hidden="true" style={{ background: DOT[item.statusTone] }} />{item.status}</em>
            </span>
            <span className="hd-settings-card-arrow" aria-hidden="true">›</span>
          </Link>)}
      </div>
    </s-section>)}
  </>;
}

// The parts down the side, grouped, each with its state. On narrow screens it
// becomes a row above the content.
function SettingsSidebar({ parts, current }: { parts: SettingsPart[]; current: string }) {
  const byId = new Map(parts.map((item) => [item.id, item]));
  return <nav className="hd-settings-nav" aria-label="Settings">
    <Link to="/app/help-desk/settings" className="hd-settings-link" aria-current={current === "overview" ? "page" : undefined}>
      <span>All settings</span>
    </Link>
    {PART_GROUPS.map((group) => <div key={group.label} className="hd-settings-group">
      <span className="hd-settings-group-label">{group.label}</span>
      {group.parts.map((id) => byId.get(id)).filter((item): item is SettingsPart => Boolean(item)).map((item) =>
        <Link key={item.id} to={partHref(item.id)} className="hd-settings-link" aria-current={current === item.id ? "page" : undefined} title={item.status}>
          <span>{item.label}</span>
          <i aria-label={item.status} style={{ background: DOT[item.statusTone] }} />
        </Link>)}
    </div>)}
  </nav>;
}

function SettingsScreen({ screen }: { screen: SettingsData }) {
  const { part: requested = "overview" } = useParams();
  const part = SETTINGS_PARTS.includes(requested) ? requested : "overview";
  const { settings, storeEmail, configured } = screen;
  const save = useFetcher<typeof action>();
  const test = useFetcher<typeof action>();
  const [values, setValues] = useState(settings);
  useEffect(() => setValues(settings), [settings]);
  const recipient = values.notifyEmail.trim() || storeEmail;
  useResultToast(save, "Help Desk settings saved");
  useResultToast(test, `Test email sent to ${recipient}`);
  const dirty = (Object.keys(settings) as (keyof typeof settings)[]).some((key) => settings[key] !== values[key]);
  const set = <K extends keyof typeof values>(key: K, value: (typeof values)[K]) => setValues((current) => ({ ...current, [key]: value }));
  const detectorConnected = screen.ai.provider === "truthscan" ? screen.ai.hasTruthscanKey : Boolean(screen.ai.sightengineUser && screen.ai.hasSightengineSecret);
  const shipStationConnected = screen.shipStation.hasKeys && screen.shipStation.keysWork && Boolean(screen.shipStation.storeId);
  const formLive = Boolean(screen.storefront.formLastSeenAt && Date.now() - new Date(screen.storefront.formLastSeenAt).getTime() < 30 * DAY);
  const { mode } = useThemeMode();
  const parts: SettingsPart[] = [
    { id: "storefront", label: "Storefront form", icon: "store", tone: "red", description: "The form customers use to send requests, and their private chat page.",
      status: formLive ? "Live on your store" : "Not added yet", statusTone: formLive ? "success" : "warning" },
    { id: "form", label: "Form options", icon: "store", tone: "red", description: "The form's topics, options, reasons and lists, in your words.",
      status: `${screen.formRows.filter((row) => row.kind === "formOption" && row.enabled).length} options offered`, statusTone: "success" },
    { id: "assistant", label: "Chat assistant", icon: "wand", tone: "blue", description: "Answers customers on their request page, and passes the chat on when they ask for a person.",
      status: !screen.assistant.enabled ? "Off" : screen.assistant.ai ? "On, with AI" : "On, keyword matching", statusTone: !screen.assistant.enabled ? "neutral" : screen.assistant.ai ? "success" : "info" },
    { id: "articles", label: "Help articles", icon: "chat", tone: "blue", description: "Answers customers find by searching your form, and that the assistant answers from.",
      status: `${screen.articles.length} article${screen.articles.length === 1 ? "" : "s"}`, statusTone: screen.articles.length ? "success" : "warning" },
    { id: "replies", label: "Saved replies", icon: "chat", tone: "green", description: "Ready answers your team inserts into any reply with one click.",
      status: `${screen.macros.length} saved`, statusTone: screen.macros.length ? "success" : "warning" },
    { id: "email", label: "Emails", icon: "email", tone: "blue", description: "Who gets alerts about new requests, and what customers receive by email.",
      status: configured ? "Sending on" : "Not set up yet", statusTone: configured ? "success" : "warning" },
    { id: "team", label: "Team", icon: "team", tone: "navy", description: "People who can be assigned tickets and chosen in Reply as.",
      status: `${screen.team.length} ${screen.team.length === 1 ? "person" : "people"}`, statusTone: screen.team.length ? "success" : "warning" },
    { id: "shipping", label: "Shipping times", icon: "clock", tone: "amber", description: "How long orders take to ship and arrive, for answers with real dates.",
      status: screen.shipping.setup ? "From your Shopify rates" : "Set up in Shopify first", statusTone: screen.shipping.setup ? "success" : "info" },
    { id: "shipstation", label: "ShipStation", icon: "order", tone: "blue", description: "Checks for labels before an address changes, and keeps ShipStation in step.",
      status: shipStationConnected ? "Connected" : screen.shipStation.hasKeys ? "Choose a store" : "Not connected", statusTone: shipStationConnected ? "success" : "warning" },
    { id: "categories", label: "Categories", icon: "flag", tone: "navy", description: "How tickets are classified, who can fix each root cause, and what to record. Edit your own lists.",
      status: `${screen.taxonomy.categories.filter((category) => category.enabled).length} categories`, statusTone: "neutral" },
    { id: "photos", label: "AI photo check", icon: "image", tone: "green", description: "Checks customer photos for AI generation, reuse and editing.",
      status: !screen.ai.enabled ? "Off" : detectorConnected ? "Detector connected" : "Detector not connected", statusTone: !screen.ai.enabled ? "neutral" : detectorConnected ? "success" : "warning" },
    { id: "appearance", label: "Appearance", icon: "settings", tone: "navy", description: "Light or dark Help Desk screens, for this browser.",
      status: mode === "auto" ? "Auto" : mode === "dark" ? "Dark" : "Light", statusTone: "neutral" },
  ];
  return <s-page heading="Help Desk settings" inlineSize="large">
    <s-link slot="breadcrumb-actions" href="/app/help-desk">Help Desk</s-link>
    {(part === "email" || part === "team") && <s-button slot="primary-action" variant="primary" disabled={!dirty} loading={save.state !== "idle"}
      onClick={() => void save.submit({ intent: "settings", ...Object.fromEntries(Object.entries(values).map(([key, value]) => [key, String(value)])) }, { method: "post" })}>Save</s-button>}
    <div className="hd-admin-page">
    <HelpDeskNavigation current="settings" />
    <div className="hd-settings">
    <SettingsSidebar parts={parts} current={part} />
    <div className="hd-settings-body">
    {part === "overview" && <SettingsHome parts={parts} />}
    {part === "assistant" && <>
      <SettingsIntro icon="wand" tone="blue" title="Chat assistant" description="Answers customers on their request page straight away, and passes the chat to your team when they ask for a person."
        status={parts.find((item) => item.id === "assistant")!.status} statusTone={parts.find((item) => item.id === "assistant")!.statusTone} />
      <AssistantSettings assistant={screen.assistant} />
    </>}
    {part === "email" && <>
    <SettingsIntro icon="email" tone="blue" title="Emails" description="Who gets alerts about new requests, and what customers receive by email."
      status={configured ? "Sending on" : "Not set up yet"} statusTone={configured ? "success" : "warning"} />
    {!configured && <s-banner tone="info" heading="Emails aren't being sent yet">
      The app server needs a mailbox login (Gmail or Brevo) before it can send email. Until then, everything still works in the app and in the customer&apos;s chat on their request page. The Channels setup guide lists what&apos;s needed.
    </s-banner>}

    <s-section heading="Team notifications">
      <s-stack gap="base">
        <s-switch label="Email me about new requests and customer replies" checked={values.notify} onChange={(event) => set("notify", event.currentTarget.checked ?? false)} />
        <s-email-field label="Send notifications to" value={values.notifyEmail} placeholder={storeEmail || "name@example.com"}
          details={storeEmail ? `Leave blank to use your store email (${storeEmail}).` : "Leave blank to use your store email."}
          error={save.data?.errors.notifyEmail} disabled={!values.notify} onInput={(event) => set("notifyEmail", event.currentTarget.value ?? "")} />
        <s-stack direction="inline">
          <s-button disabled={!configured || !recipient} loading={test.state !== "idle"} onClick={() => void test.submit({ intent: "test-email", to: recipient }, { method: "post" })}>Send test email</s-button>
        </s-stack>
      </s-stack>
    </s-section>

    <s-section heading="Customer emails">
      <s-stack gap="base">
        <s-switch label="Send customers a confirmation with their ticket number" details="Includes a private link where they can follow their request and reply."
          checked={values.autoReply} onChange={(event) => set("autoReply", event.currentTarget.checked ?? false)} />
        <s-switch label="Email customers when their ticket is In progress or Resolved" details="Sent when your team changes the status. Replies are always emailed."
          checked={values.statusEmails} onChange={(event) => set("statusEmails", event.currentTarget.checked ?? false)} />
        <s-text-area label="Reply signature" rows={3} value={values.signature} maxLength={2000} placeholder={"Best regards,\nThe support team"}
          details="Added to the end of every reply emailed to a customer." error={save.data?.errors.signature} onInput={(event) => set("signature", event.currentTarget.value ?? "")} />
      </s-stack>
    </s-section>

    </>}
    {part === "team" && <>
      <SettingsIntro icon="team" tone="navy" title="Team" description="People who can be assigned tickets and chosen in Reply as."
        status={`${screen.team.length} ${screen.team.length === 1 ? "person" : "people"}`} statusTone={screen.team.length ? "success" : "warning"} />
      <StaffList staff={screen.staff} me={screen.me} />
      <s-section heading="Other names">
        <s-text-field label="Extra team members" value={values.team} placeholder="e.g. Priya, Warehouse team"
          details="For people who don't have a Shopify login. Separate names with commas. They can be assigned tickets and chosen in Reply as." onInput={(event) => set("team", event.currentTarget.value ?? "")} />
      </s-section>
    </>}

    {part === "categories" && <CategoriesGuide />}
    {part === "form" && <FormOptions rows={screen.formRows} />}

    {part === "appearance" && <AppearanceSettings />}

    {part === "photos" && <>
      <SettingsIntro icon="image" tone="green" title="AI photo check" description="Checks every customer photo for AI generation, reuse from another request and editing."
        status={!screen.ai.enabled ? "Off" : detectorConnected ? "Detector connected" : "Detector not connected"}
        statusTone={!screen.ai.enabled ? "neutral" : detectorConnected ? "success" : "warning"} />
      <AiSettings ai={screen.ai} />
    </>}

    {part === "articles" && <>
      <SettingsIntro icon="chat" tone="blue" title="Help articles" description="Answers customers find by searching your storefront form, before they send a request."
        status={`${screen.articles.length} articles`} statusTone={screen.articles.length ? "success" : "warning"} />
      <HelpArticles screen={screen} />
    </>}

    {part === "replies" && <>
      <SettingsIntro icon="chat" tone="green" title="Saved replies" description="Ready answers your team can insert into any reply with one click."
        status={`${screen.macros.length} saved`} statusTone={screen.macros.length ? "success" : "warning"} />
      <SavedReplies macros={screen.macros} />
    </>}

    {part === "shipping" && <ShippingTimes shipping={screen.shipping} />}

    {part === "shipstation" && <>
      <SettingsIntro icon="order" tone="blue" title="ShipStation" description="Checks for shipping labels before an order's address changes, and keeps ShipStation's address in step."
        status={shipStationConnected ? "Connected" : screen.shipStation.hasKeys ? "Choose a store" : "Not connected"} statusTone={shipStationConnected ? "success" : "warning"} />
      <ShipStationSettings shipStation={screen.shipStation} />
      <ShipStationRatesSettings shipStation={screen.shipStation} />
    </>}

    {part === "storefront" && <>
      <SettingsIntro icon="store" tone="red" title="Storefront form" description="The form customers use to send requests, and their private chat page."
        status={formLive ? "Live on your store" : "Not added yet"} statusTone={formLive ? "success" : "warning"} />
      <s-section heading="Add the form to your store">
        <s-stack gap="base">
          <ol style={{ margin: 0, paddingLeft: 20, display: "grid", gap: 8 }}>
            <li><s-text>Create a page, such as Contact or Support.</s-text></li>
            <li><s-text>Add the Help Desk form block to it in the theme editor, then save.</s-text></li>
            <li><s-text>Send a test request with a photo. It appears in your inbox within a few seconds.</s-text></li>
          </ol>
          <s-stack direction="inline" gap="small-200">
            <s-button href="shopify://admin/pages/new" target="_blank" icon="page">Create page</s-button>
            <s-button variant="primary" target="_blank" icon="theme-edit"
              href={`shopify://admin/themes/current/editor?template=page&addAppBlockId=${screen.storefront.apiKey}/help_desk&target=newAppsSection`}>Add form block</s-button>
          </s-stack>
          {screen.storefront.formLastSeenAt && <s-text color="subdued">Last opened by a customer {since(screen.storefront.formLastSeenAt)}.</s-text>}
        </s-stack>
      </s-section>
      <AddressSuggestions enabled={screen.storefront.hasPlacesKey} />
      <s-section heading="What customers get">
        <s-unordered-list>
          <s-list-item>A request number and a private page where they chat with your team, live.</s-list-item>
          <s-list-item>Signed-in customers pick from their own orders and see their past requests.</s-list-item>
          <s-list-item>Their photos are checked automatically by the AI photo check.</s-list-item>
        </s-unordered-list>
      </s-section>
    </>}
    </div>
    </div>
    </div>
  </s-page>;
}


export default function HelpDeskSettings() {
  // A teammate's changes, and what customers search, show up here too; not while something is being saved.
  const saving = useFetchers().some((fetcher) => fetcher.state !== "idle");
  useLiveRefresh({ scope: "settings", paused: saving });
  return <SettingsScreen screen={useLoaderData<typeof loader>()} />;
}
