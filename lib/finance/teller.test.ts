import { describe, expect, it } from "vitest";
import { sanitize, tellerConfig, TellerError } from "./teller";

const b64 = (s: string) => Buffer.from(s).toString("base64");
const env = (vars: Record<string, string>) => vars as unknown as NodeJS.ProcessEnv;
const PEM_CERT = b64("-----BEGIN CERTIFICATE-----\nnot-a-real-cert\n-----END CERTIFICATE-----\n");
const PEM_KEY = b64("-----BEGIN PRIVATE KEY-----\nnot-a-real-key\n-----END PRIVATE KEY-----\n");

describe("tellerConfig", () => {
  it("missing env is a clear 'not configured', not a crash", () => {
    const r = tellerConfig(env({}));
    expect(r).toEqual({ ok: false, reason: expect.stringMatching(/^Teller not configured/) });
  });

  it("sandbox needs no certificate", () => {
    const r = tellerConfig(env({ TELLER_ENV: "sandbox" }));
    expect(r.ok && r.config.env).toBe("sandbox");
  });

  it("development and production refuse to run without the client certificate", () => {
    for (const name of ["development", "production"]) {
      const r = tellerConfig(env({ TELLER_ENV: name }));
      expect(r.ok).toBe(false);
      expect(!r.ok && r.reason).toMatch(/TELLER_CERT_B64/);
    }
    const bad = tellerConfig(env({ TELLER_ENV: "development", TELLER_CERT_B64: b64("nope"), TELLER_KEY_B64: b64("nope") }));
    expect(!bad.ok && bad.reason).toMatch(/PEM/);
    const good = tellerConfig(env({ TELLER_ENV: "development", TELLER_CERT_B64: PEM_CERT, TELLER_KEY_B64: PEM_KEY }));
    expect(good.ok && good.config.env).toBe("development");
  });

  it("an unknown environment name is refused", () => {
    expect(tellerConfig(env({ TELLER_ENV: "live" })).ok).toBe(false);
  });
});

describe("sanitize", () => {
  const token = "token_ab12cd34ef56gh78";

  it("removes the token, its Basic encoding, and anything token-shaped", () => {
    const basic = Buffer.from(`${token}:`).toString("base64");
    const out = sanitize(`failed for ${token} with Authorization: Basic ${basic} and test_token_ky6igyqi3qxa4`, [token]);
    expect(out).not.toContain(token);
    expect(out).not.toContain(basic);
    expect(out).not.toContain("test_token_ky6igyqi3qxa4");
    expect(out).toContain("[redacted]");
  });

  it("accepts Errors, strips control characters and caps length", () => {
    expect(sanitize(new Error("line1\nline2"))).toBe("line1 line2");
    expect(sanitize("x".repeat(1000)).length).toBe(300);
  });
});

describe("TellerError", () => {
  it("classifies disconnects and retryable failures from Teller's documented codes", () => {
    expect(new TellerError("m", 404, "enrollment.disconnected.user_action.mfa_required").disconnected).toBe(true);
    expect(new TellerError("m", 403, "http_403").disconnected).toBe(true);
    expect(new TellerError("m", 410, "account.closed").disconnected).toBe(false);
    expect(new TellerError("m", 429, "rate_limited").retryable).toBe(true);
    expect(new TellerError("m", 502, "bad_gateway").retryable).toBe(true);
    expect(new TellerError("m", 400, "bad_request").retryable).toBe(false);
  });
});
