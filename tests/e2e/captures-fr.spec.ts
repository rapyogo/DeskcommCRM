/**
 * ESSAI du fork : photographie les écrans en français, ordinateur et mobile.
 * Ne fait pas partie de la PR officielle.
 *
 * Un écran en panne n'arrête pas les autres : il est noté dans
 * `captures-fr/RAPPORT.md`, et le test échoue à la fin si le rapport contient
 * une panne. Les phrases restées en portugais sont listées sans faire échouer :
 * une donnée du compte de test peut coïncider avec une clé du dictionnaire.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import * as path from "node:path";

import { createClient } from "@supabase/supabase-js";

import { credenciaisSupabaseDeTeste } from "../../scripts/lib/env-de-teste";
import CATALOGUE_FR from "../../lib/i18n/traducoes/fr.json";
import { expect, test, type Page } from "./helpers/test";
import { lerCreds, loginComoAdmin } from "./helpers/login-admin";

const DOSSIER = path.join(process.cwd(), "captures-fr");
const PRAZO = 60_000;

const ECRANS: [nom: string, url: string][] = [
  ["inbox", "/app/inbox"],
  ["cold-call", "/app/cold-call"],
  ["kanban", "/app/kanban?lista=1"],
  ["contacts", "/app/contacts"],
  ["taches", "/app/tasks"],
  ["agenda", "/app/agenda"],
  ["radar", "/app/radar"],
  ["agents-ia", "/app/ai/agents"],
  ["connexions", "/app/connections"],
  ["indicateurs", "/app/metrics"],
  ["parametres", "/app/settings"],
  ["profil", "/app/settings/profile"],
];

/** Phrases portugaises dont le français est différent. */
const DOIT_CHANGER = new Set(
  Object.entries(CATALOGUE_FR as Record<string, string>)
    .filter(([pt, fr]) => fr && fr !== pt)
    .map(([pt]) => pt),
);

const pannes: string[] = [];
const enPortugais: string[] = [];
const vus: string[] = [];

async function textesVisibles(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const sortie: string[] = [];
    const marche = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = marche.nextNode(); n; n = marche.nextNode()) {
      const texte = (n.textContent ?? "").replace(/\s+/g, " ").trim();
      const parent = n.parentElement;
      if (!texte || !parent || parent.closest("script,style,noscript")) continue;
      if (parent.getClientRects().length === 0) continue;
      sortie.push(texte);
    }
    return sortie;
  });
}

async function photographier(page: Page, nom: string, url?: string): Promise<void> {
  try {
    if (url) {
      const reponse = await page.goto(url, { timeout: PRAZO });
      if (reponse && reponse.status() >= 400) pannes.push(`${nom} : réponse ${reponse.status()} sur ${url}`);
    }
    await page.waitForLoadState("networkidle", { timeout: PRAZO });
    await page.waitForTimeout(800);
    for (const texte of new Set(await textesVisibles(page))) {
      if (DOIT_CHANGER.has(texte)) enPortugais.push(`${nom} : « ${texte} »`);
    }
    vus.push(nom);
  } catch (erreur) {
    pannes.push(`${nom} : ${(erreur as Error).message.split("\n")[0]}`);
  }
  await page
    .screenshot({ path: path.join(DOSSIER, `${nom}.png`) })
    .catch((erreur: Error) => pannes.push(`${nom} : capture impossible (${erreur.message.split("\n")[0]})`));
}

/** Allume Cold Call, crée son funnel par la vraie route et y met trois fiches. */
async function preparerColdCall(page: Page, orgId: string): Promise<void> {
  const c = credenciaisSupabaseDeTeste();
  const base = createClient(c.url, c.serviceRole, { auth: { autoRefreshToken: false, persistSession: false } });

  const reglage = await base
    .from("platform_config")
    .upsert(
      { chave: "MODULO_COLD_CALL", valor: "ligado", eh_segredo: false, semeado_do_env: false },
      { onConflict: "chave" },
    );
  if (reglage.error) throw new Error(`module Cold Call : ${reglage.error.message}`);

  const reponse = await page.evaluate(async () => {
    const r = await fetch("/api/v1/cold-call", { method: "POST" });
    return { statut: r.status, corps: await r.text() };
  });
  if (reponse.statut >= 400) throw new Error(`création du funnel : ${reponse.statut} ${reponse.corps}`);
  const funnel = (JSON.parse(reponse.corps) as { data: { id: string } }).data.id;

  const etape = await base
    .from("crm_stages")
    .select("id")
    .eq("organization_id", orgId)
    .eq("pipeline_id", funnel)
    .order("position")
    .limit(1)
    .single();
  if (etape.error) throw new Error(`étape du funnel : ${etape.error.message}`);

  const fiches = ["Amina Kabongo", "Café du Fleuve", "Joseph Ilunga"];
  for (const [i, nom] of fiches.entries()) {
    const contact = await base
      .from("contacts")
      .insert({ organization_id: orgId, name: nom, display_name: nom, phone_number: `+551199990010${i}` })
      .select("id")
      .single();
    if (contact.error) throw new Error(`contact ${nom} : ${contact.error.message}`);
    const fiche = await base.from("crm_leads").insert({
      organization_id: orgId,
      pipeline_id: funnel,
      stage_id: etape.data.id,
      contact_id: contact.data.id,
      title: nom,
      position_in_stage: (i + 1) * 1000,
      source: "manual",
    });
    if (fiche.error) throw new Error(`fiche ${nom} : ${fiche.error.message}`);
  }
}

async function passerEnFrancais(page: Page): Promise<void> {
  const bouton = page.getByTestId("seletor-de-idioma");
  await page.evaluate(() => {
    (window as unknown as { __avant?: boolean }).__avant = true;
  });
  await bouton.click();
  await page.getByTestId("idioma-fr").click();
  await page.waitForFunction(() => !(window as unknown as { __avant?: boolean }).__avant, undefined, {
    timeout: PRAZO,
  });
  await page.waitForLoadState("networkidle", { timeout: PRAZO });
  await expect(bouton).toHaveText("FR");
}

test.afterAll(() => {
  mkdirSync(DOSSIER, { recursive: true });
  const liste = (lignes: string[]) => (lignes.length ? lignes.map((l) => `- ${l}`).join("\n") : "- aucune");
  writeFileSync(
    path.join(DOSSIER, "RAPPORT.md"),
    [
      "# Captures en français",
      "",
      `Écrans lus : ${vus.length}`,
      "",
      "## Pannes",
      liste(pannes),
      "",
      "## Phrases restées en portugais (à vérifier à l'œil)",
      liste(enPortugais),
      "",
    ].join("\n"),
  );
});

test("les écrans en français, ordinateur et mobile", async ({ page, browser, baseURL }) => {
  test.setTimeout(20 * 60_000);
  mkdirSync(DOSSIER, { recursive: true });

  // Connexion : un visiteur dont le navigateur est en français.
  const visiteur = await browser.newContext({ baseURL, locale: "fr-FR", viewport: { width: 1440, height: 900 } });
  const pageVisiteur = await visiteur.newPage();
  await photographier(pageVisiteur, "ordinateur-connexion", "/login");
  await pageVisiteur.setViewportSize({ width: 390, height: 844 });
  await photographier(pageVisiteur, "mobile-connexion");
  await visiteur.close();

  // La connexion du compte de test passe par l'écran en portugais (le helper
  // cherche « Entrar »), puis le compte choisit le français comme une personne.
  await page.setViewportSize({ width: 1440, height: 900 });
  const creds = await loginComoAdmin(page, lerCreds());
  await page.goto("/app/inbox");
  await page.waitForLoadState("networkidle", { timeout: PRAZO });
  await passerEnFrancais(page);

  const donnees = creds as unknown as { org_id: string; queue?: { conversation_id?: string } };
  await preparerColdCall(page, donnees.org_id).catch((erreur: Error) => {
    pannes.push(`préparation de Cold Call : ${erreur.message}`);
  });

  const ecrans = [...ECRANS];
  if (donnees.queue?.conversation_id) {
    ecrans.splice(1, 0, ["inbox-conversation", `/app/inbox?id=${donnees.queue.conversation_id}`]);
  } else {
    pannes.push("inbox-conversation : aucune conversation de test trouvée");
  }

  for (const [nom, url] of ecrans) await photographier(page, `ordinateur-${nom}`, url);

  const telephone = await browser.newContext({
    baseURL,
    locale: "fr-FR",
    storageState: await page.context().storageState(),
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  });
  const pageTelephone = await telephone.newPage();
  for (const [nom, url] of ecrans) await photographier(pageTelephone, `mobile-${nom}`, url);
  await telephone.close();

  expect(pannes, "écrans en panne, voir captures-fr/RAPPORT.md").toEqual([]);
});
