// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { DeskApi } from "../src/desk";
import type { AccessEntry, CapabilityAccessEntry, PersonalConsent } from "../src/desk/data";
import { PersonalPage } from "../src/desk/personal";
import { deskStrings as s } from "../src/desk/strings";
import { EDUCATION_PACK, EDUCATION_OFFICER, renderDeskPack } from "./helpers";

afterEach(() => { window.location.hash = ""; });

const STAMP = "2026-11-30T09:00:00.000Z";
const CAPABILITY_ID = "urn:junctura:capability:99999999-9999-4999-8999-999999999999:lookup";
const APP_ID = "66666666-6666-4666-8666-666666666666";
const PROVIDER_ID = "77777777-7777-4777-8777-777777777777";

const activeConsent = (): PersonalConsent => ({
  consentId: "11111111-1111-4111-8111-111111111111",
  consumer: { appId: APP_ID, displayName: "Ứng dụng tra cứu" },
  capabilityId: CAPABILITY_ID,
  capabilityTitle: "Tra cứu hồ sơ",
  purposes: ["service_review"],
  createdAt: "2026-11-20T08:00:00Z",
  expiresAt: "2027-01-01T00:00:00Z",
  revokedAt: null,
  state: "active",
});

const revokedConsent = (): PersonalConsent => ({
  consentId: "22222222-2222-4222-8222-222222222222",
  recipientUnit: "phong-giao-duc",
  capabilityId: CAPABILITY_ID,
  capabilityTitle: "Đối chiếu dữ liệu",
  purposes: ["verification"],
  createdAt: "2026-11-21T08:00:00Z",
  expiresAt: "2027-02-01T00:00:00Z",
  revokedAt: "2026-11-25T08:00:00Z",
  state: "revoked",
});

const capabilityEntry = (): CapabilityAccessEntry => ({
  source: "capability",
  accessId: "capability:33333333-3333-4333-8333-333333333333",
  accessedAt: "2026-11-29T08:00:00Z",
  purpose: "service_review",
  flaggedAt: null,
  executionId: "33333333-3333-4333-8333-333333333333",
  state: "succeeded",
  emergency: true,
  review: "pending",
  consumer: { appId: APP_ID, displayName: "Ứng dụng tra cứu" },
  provider: { appId: PROVIDER_ID, displayName: "Ứng dụng cung cấp" },
  capability: { capabilityId: CAPABILITY_ID, version: "1.0.0", title: "Tra cứu hồ sơ" },
  exceptionalAccess: true,
});

const applicationEntry = (): AccessEntry => ({
  source: "application",
  accessId: "app:44444444-4444-4444-8444-444444444444",
  accessedAt: "2026-11-28T08:00:00Z",
  purpose: "service_review",
  flaggedAt: null,
  app: { appId: APP_ID, displayName: "Ứng dụng tra cứu" },
  action: "record.viewed",
  outcome: "denied",
  reader: "nguyen-van-a",
  unit: "truong",
});

interface PostCall {
  path: string;
  body: unknown;
  key?: string;
}

function makeApi({ consents = [activeConsent(), revokedConsent()], entries = [capabilityEntry(), applicationEntry()] } = {}) {
  let consentState = [...consents];
  let entryState = [...entries];
  const gets: string[] = [];
  const posts: PostCall[] = [];
  const api: DeskApi = {
    getJson: async path => {
      gets.push(path);
      if (path === "/api/me/consents") return { consents: consentState } as never;
      if (path.startsWith("/api/me/data-access")) {
        return { entries: entryState, nextCursor: null, truncated: false, generatedAt: STAMP } as never;
      }
      throw new Error(`unexpected ${path}`);
    },
    postJson: async (path, body, opts) => {
      posts.push({ path, body, ...(opts?.idempotencyKey ? { key: opts.idempotencyKey } : {}) });
      if (path === "/api/me/consents") {
        const input = body as Record<string, unknown>;
        const created: PersonalConsent = {
          consentId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          ...(typeof input.consumerAppId === "string"
            ? { consumer: { appId: input.consumerAppId, displayName: "Ứng dụng mới" } }
            : { recipientUnit: String(input.recipientUnit) }),
          capabilityId: String(input.capabilityId),
          capabilityTitle: "Năng lực mới",
          purposes: input.purposes as string[],
          createdAt: STAMP,
          expiresAt: String(input.expiresAt),
          revokedAt: null,
          state: "active",
        };
        consentState = [created, ...consentState];
        return created as never;
      }
      if (path.endsWith("/revoke")) {
        const consentId = path.split("/")[4];
        consentState = consentState.map(consent => consent.consentId === consentId
          ? { ...consent, state: "revoked", revokedAt: STAMP }
          : consent);
        return null;
      }
      if (path.endsWith("/flag")) {
        const accessId = path.slice("/api/me/data-access/".length, -"/flag".length);
        entryState = entryState.map(entry => entry.accessId === accessId ? { ...entry, flaggedAt: STAMP } : entry);
        return { accessId, flaggedAt: STAMP } as never;
      }
      if (path.includes("/emergency-accesses/")) {
        return { executionId: capabilityEntry().executionId, submittedAt: STAMP } as never;
      }
      throw new Error(`unexpected ${path}`);
    },
    patchJson: async () => { throw new Error("not used here"); },
    getBlob: async () => new Blob(),
    postBytes: async () => null as never,
    postForm: async () => null as never,
  };
  return { api, gets, posts };
}

const renderPersonal = (api: DeskApi) =>
  renderDeskPack(EDUCATION_PACK, EDUCATION_OFFICER, <PersonalPage />, api, () => {}, true);

describe("personal data-rights portal", () => {
  it("lists the caller's consents and re-reads the stored state after a revocation", async () => {
    const fake = makeApi();
    renderPersonal(fake.api);
    const activeTitle = await screen.findByText("Tra cứu hồ sơ");
    const activeItem = activeTitle.closest("li") as HTMLElement;
    expect(within(activeItem).getByText(s.personal.consent.stateActive)).toBeTruthy();
    expect(screen.getByText(s.personal.consent.stateRevoked)).toBeTruthy();

    fireEvent.click(within(activeItem).getByRole("button", { name: s.personal.consent.revoke }));
    await waitFor(() => expect(fake.posts[0]).toEqual({
      path: `/api/me/consents/${activeConsent().consentId}/revoke`,
      body: {},
    }));
    await waitFor(() => expect(fake.gets.filter(path => path === "/api/me/consents").length).toBe(2));
    expect(within(activeItem).getByText(s.personal.consent.stateRevoked)).toBeTruthy();
    expect(within(activeItem).queryByRole("button", { name: s.personal.consent.revoke })).toBeNull();
  });

  it("grants a consent to an application with a stable idempotency key and refreshes the list", async () => {
    const fake = makeApi();
    renderPersonal(fake.api);
    await screen.findByText("Tra cứu hồ sơ");

    fireEvent.change(screen.getByLabelText(s.personal.consent.capabilityLabel), { target: { value: CAPABILITY_ID } });
    fireEvent.change(screen.getByLabelText(s.personal.consent.appLabel), { target: { value: APP_ID } });
    fireEvent.change(screen.getByLabelText(s.personal.consent.purposesLabel), { target: { value: "service_review, verification" } });
    const localExpiry = "2027-06-30T12:00";
    fireEvent.change(screen.getByLabelText(s.personal.consent.expiresLabel), { target: { value: localExpiry } });
    fireEvent.click(screen.getByRole("button", { name: s.personal.consent.submit }));

    await screen.findByText(s.personal.consent.createdDone);
    expect(fake.posts[0]?.path).toBe("/api/me/consents");
    expect(fake.posts[0]?.body).toEqual({
      capabilityId: CAPABILITY_ID,
      consumerAppId: APP_ID,
      purposes: ["service_review", "verification"],
      expiresAt: new Date(localExpiry).toISOString(),
    });
    expect(fake.posts[0]?.key).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    await screen.findByText("Năng lực mới");
    expect(fake.gets.filter(path => path === "/api/me/consents").length).toBe(2);
  });

  it("grants to a unit with recipientUnit and never sends an app id", async () => {
    const fake = makeApi();
    renderPersonal(fake.api);
    await screen.findByText("Tra cứu hồ sơ");

    fireEvent.change(screen.getByLabelText(s.personal.consent.capabilityLabel), { target: { value: CAPABILITY_ID } });
    fireEvent.change(screen.getByLabelText(s.personal.consent.recipientLabel), { target: { value: "unit" } });
    fireEvent.change(screen.getByLabelText(s.personal.consent.unitLabel), { target: { value: "phong-giao-duc" } });
    fireEvent.change(screen.getByLabelText(s.personal.consent.purposesLabel), { target: { value: "verification" } });
    fireEvent.change(screen.getByLabelText(s.personal.consent.expiresLabel), { target: { value: "2027-06-30T12:00" } });
    fireEvent.click(screen.getByRole("button", { name: s.personal.consent.submit }));

    await screen.findByText(s.personal.consent.createdDone);
    expect(fake.posts[0]?.body).toMatchObject({ recipientUnit: "phong-giao-duc" });
    expect(fake.posts[0]?.body).not.toHaveProperty("consumerAppId");
  });

  it("shows the access history, flags a suspicious entry and re-reads the stored flag", async () => {
    const fake = makeApi();
    renderPersonal(fake.api);
    await screen.findByText("Tra cứu hồ sơ");
    fireEvent.click(screen.getByRole("tab", { name: s.personal.tabs.access }));

    await screen.findByText("Ứng dụng cung cấp");
    expect(screen.getByText(s.personal.access.emergency)).toBeTruthy();
    expect(screen.getByText(s.personal.access.reviewPending)).toBeTruthy();
    expect(screen.getByText(s.personal.access.outcomeDenied)).toBeTruthy();

    fireEvent.click(screen.getAllByRole("button", { name: s.personal.access.flag })[0]);
    await waitFor(() => expect(fake.posts[0]).toEqual({
      path: `/api/me/data-access/${capabilityEntry().accessId}/flag`,
      body: { reason: "unrecognized" },
    }));
    await screen.findByText(s.personal.access.flagged);
    expect(fake.gets.filter(path => path.startsWith("/api/me/data-access")).length).toBe(2);
  });

  it("sends emergency feedback for the break-glass entry with the chosen decision", async () => {
    const fake = makeApi();
    renderPersonal(fake.api);
    await screen.findByText("Tra cứu hồ sơ");
    fireEvent.click(screen.getByRole("tab", { name: s.personal.tabs.access }));

    await screen.findByText(s.personal.access.feedbackTitle);
    fireEvent.change(screen.getByLabelText(s.personal.access.feedbackDecision), { target: { value: "recognized" } });
    fireEvent.change(screen.getByLabelText(s.personal.access.feedbackMessage), { target: { value: "Tôi đã nhờ đơn vị kiểm tra." } });
    fireEvent.click(screen.getByRole("button", { name: s.personal.access.feedbackSubmit }));

    await screen.findByText(s.personal.access.feedbackDone);
    expect(fake.posts[0]).toEqual({
      path: `/api/me/emergency-accesses/${capabilityEntry().executionId}/feedback`,
      body: { decision: "recognized", message: "Tôi đã nhờ đơn vị kiểm tra." },
    });
  });
});
