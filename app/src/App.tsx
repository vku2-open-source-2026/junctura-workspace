// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
import { Button, Card, SelectField, SignInPage, Skeleton } from "@junctura/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { ApiError, configureApi, getBlob, getJson, patchJson, postBytes, postForm, postJson, streamEvents } from "./api";
import { auth, handleCallback, login, refreshSession, signOut, useSession } from "./auth";
import { readableIdentifier, type DeskDirectoryCache } from "./desk/context";
import { loadConfig, type PortalConfig } from "./config";
import { ASSISTANT_ROUTE, DeskNotFound, DeskProvider, deskPageFor, isDeskRoute, type DeskApi } from "./desk";
import { PublicHome } from "./pages/PublicHome";
import { useHashRoute } from "./router";
import { fetchStaffProfile, staffUnitsFromMe, type Staff, type StaffUnit } from "./session";
import { PackProvider } from "./pack/data";
import { RecordTypeDetailPage, RecordTypesPage, UnitsPage, WorkflowsPage } from "./space";
import { strings } from "./strings";

const RECORD_TYPE_DETAIL = /^\/hop-dong\/([a-z][a-z0-9-]{0,62})$/;
const DESK_HOME = "/lam-viec";
const deskApi: DeskApi = { getJson, postJson, patchJson, getBlob, postBytes, postForm, streamEvents };

/** The public page for a hash route; unknown routes show the home page. */
export function pageFor(route: string) {
  const detail = RECORD_TYPE_DETAIL.exec(route);
  if (detail) return <RecordTypeDetailPage slug={detail[1]} />;
  if (route === "/hop-dong") return <RecordTypesPage />;
  if (route === "/quy-trinh") return <WorkflowsPage />;
  if (route === "/co-so") return <UnitsPage />;
  return <PublicHome />;
}

function Splash() {
  return (
    <div className="grid min-h-dvh place-items-center bg-app px-4">
      <Skeleton lines={2} className="w-56" />
    </div>
  );
}

/**
 * The signed-in gate of the desk: the backend resolves the caller's verified
 * Directory membership (`GET /api/me`); there is no client-side account list.
 * A multi-unit account explicitly selects its unit before entering the desk.
 */
function StaffGate({ config, children }: { config: PortalConfig; children: (staff: Staff) => React.ReactNode }) {
  const [state, setState] = useState<"loading" | "ok" | "choose" | "refused" | "failed">("loading");
  const [staff, setStaff] = useState<Staff | null>(null);
  const [unit, setUnit] = useState(auth.chosenUnit);
  const [units, setUnits] = useState<StaffUnit[]>([]);
  const [selection, setSelection] = useState("");

  useEffect(() => {
    let live = true;
    setState("loading");
    fetchStaffProfile(getJson, unit?.id)
      .then(profile => {
        if (!live) return;
        if (!profile || (unit && profile.facility !== unit.id)) {
          setState("failed");
          return;
        }
        auth.chooseUnit(unit);
        setStaff(unit ? { ...profile, unitName: unit.name ?? readableIdentifier(unit.id) } : profile);
        setState("ok");
      })
      .catch(error => {
        if (!live || !auth.get()) return;
        if (error instanceof ApiError && error.status === 403) {
          if (unit) {
            auth.chooseUnit(null);
            setUnit(null);
            setSelection("");
            return;
          }
          if (error.details?.units !== undefined) {
            const choices = staffUnitsFromMe(error.details);
            if (choices) setUnits(choices);
            setState(choices ? "choose" : "failed");
            return;
          }
          setState("refused");
        } else {
          setState("failed");
        }
      });
    return () => { live = false; };
  }, [unit]);

  if (state === "ok" && staff) return <>{children(staff)}</>;
  if (state === "choose") {
    return (
      <main id="main" className="grid min-h-dvh place-items-center bg-app px-4 py-8 text-ink">
        <Card title={strings.signIn.unitTitle} className="w-full max-w-md">
          <form className="grid gap-4" onSubmit={event => {
            event.preventDefault();
            const choice = units.find(candidate => candidate.id === selection);
            if (choice) setUnit(choice);
          }}>
            <p className="text-sm text-ink-2">{strings.signIn.unitHelp}</p>
            <SelectField label={strings.signIn.unitLabel} placeholder={strings.signIn.unitPlaceholder}
              value={selection} onChange={event => setSelection(event.target.value)} required
              options={units.map(({ id, name }) => ({ value: id, label: name ?? readableIdentifier(id) }))} />
            <div className="flex flex-wrap gap-2">
              <Button type="submit">{strings.signIn.unitContinue}</Button>
              <Button variant="secondary" onClick={() => { void signOut(config); }}>{strings.signIn.signOut}</Button>
            </div>
          </form>
        </Card>
      </main>
    );
  }
  if (state === "refused") {
    return (
      <SignInPage product={strings.app.name} title={strings.signIn.title} subtitle={strings.signIn.notStaff}
        note={strings.signIn.note} signInLabel={strings.signIn.signOut} onSignIn={() => { void signOut(config); }} onBack={() => { window.location.hash = "#/"; }} />
    );
  }
  if (state === "failed") {
    return (
      <SignInPage product={strings.app.name} title={strings.signIn.title} subtitle={strings.signIn.failed}
        note={strings.signIn.note} signInLabel={strings.signIn.signOut} onSignIn={() => { void signOut(config); }} onBack={() => { window.location.hash = "#/"; }} />
    );
  }
  return <Splash />;
}

/**
 * Root of Cổng Junctura Workspace, the GUI of Layer 2. The pack projection is
 * fetched once from the backend's public route and provided to every page; one
 * built bundle presents whichever pack the backend serves. Public pages explain
 * the workspace and present the installed pack. The signed-in workspace, in the
 * order of the brief, is H (#/lam-viec: today, notices, directory), P (#/ho-so:
 * cross-unit cases) and D (#/dieu-hanh: live figures); it signs staff in with
 * Junctura and works on Layer 1. End users never sign in here: they use the
 * Layer 3 applications.
 */
export function PortalApp() {
  return (
    <PackProvider>
      <PortalContent />
    </PackProvider>
  );
}

function PortalContent() {
  const [route, navigate] = useHashRoute();
  const [config, setConfig] = useState<PortalConfig | null>(null);
  const [message, setMessage] = useState<string | undefined>(undefined);
  const session = useSession();
  const signedIn = session !== null;
  const directoryCache = useMemo<DeskDirectoryCache>(() => ({}), [signedIn]);

  useEffect(() => { window.scrollTo?.(0, 0); }, [route]);

  useEffect(() => {
    void loadConfig().then(loaded => {
      configureApi(loaded.juncturaUrl, () => refreshSession(loaded));
      setConfig(loaded);
    });
  }, []);

  // Finish an OIDC redirect exactly once per page load, then return to where sign-in started.
  const handled = useRef(false);
  useEffect(() => {
    if (!config || handled.current) return;
    handled.current = true;
    if (!new URLSearchParams(window.location.search).has("code")) return;
    handleCallback(config)
      .then(returnTo => navigate(returnTo && isDeskRoute(returnTo) ? returnTo : DESK_HOME))
      .catch(() => { setMessage(strings.signIn.badRedirect); navigate(DESK_HOME); });
  }, [config, navigate]);

  // A 401 during use ends the session with a clear message.
  const wasSignedIn = useRef(false);
  useEffect(() => {
    if (session) { wasSignedIn.current = true; return; }
    if (!wasSignedIn.current) return;
    wasSignedIn.current = false;
    if (auth.clearedBy() === "unauthorized") setMessage(strings.signIn.sessionEnded);
  }, [session]);

  if (!isDeskRoute(route)) return pageFor(route);
  if (!config) return <Splash />;

  if (!session) {
    const startSignIn = () => {
      setMessage(undefined);
      void login(config).catch(() => setMessage(strings.signIn.failed));
    };
    return (
      <SignInPage product={strings.app.name} title={strings.signIn.title} subtitle={strings.signIn.subtitle}
        note={strings.signIn.note} message={message} onSignIn={startSignIn} onBack={() => navigate("/")} />
    );
  }

  return (
    <StaffGate config={config}>
      {staff => (
        <DeskProvider staff={staff} api={deskApi} signOut={() => { void signOut(config); }}
          directoryCache={directoryCache} sameClient={config.oidcMode === "same-client"} provenance={config.provenance}>
          {route === ASSISTANT_ROUTE && staff.features?.assistant !== true
            ? <DeskNotFound />
            : deskPageFor(route) ?? deskPageFor(DESK_HOME)}
        </DeskProvider>
      )}
    </StaffGate>
  );
}
