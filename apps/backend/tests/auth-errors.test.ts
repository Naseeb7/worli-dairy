import request from "supertest";
import jwt from "jsonwebtoken";
import { createApp } from "../src/app";
import { User } from "../src/domains/users/user.model";
import { env } from "../src/config/env";

jest.mock("../src/domains/users/user.model", () => ({ User: { findOne: jest.fn(), findById: jest.fn(), find: jest.fn(), updateOne: jest.fn() } }));
const app = createApp();
const tokenFor = (sub: string, expiresIn?: string) => `Bearer ${jwt.sign({ sub }, env.JWT_SECRET, expiresIn ? { expiresIn: expiresIn as jwt.SignOptions["expiresIn"] } : {})}`;
const query = (value: unknown) => ({ lean: jest.fn().mockResolvedValue(value) });

beforeEach(() => jest.clearAllMocks());

describe("authentication error handling", () => {
  it("returns INVALID_TOKEN for malformed JWTs", async () => {
    const response = await request(app).get("/api/v1/auth/me").set("Authorization", "Bearer invalid.jwt.token");
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe("INVALID_TOKEN");
  });

  it("returns SESSION_EXPIRED for expired JWTs", async () => {
    const response = await request(app).get("/api/v1/auth/me").set("Authorization", tokenFor("user-1", "-1s"));
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe("SESSION_EXPIRED");
  });

  it("returns SESSION_INVALIDATED when the user is missing or inactive", async () => {
    (User.findById as jest.Mock).mockReturnValue(query(null));
    const response = await request(app).get("/api/v1/auth/me").set("Authorization", tokenFor("missing-user"));
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe("SESSION_INVALIDATED");
  });

  it("invalidates users with unsupported current roles", async () => {
    (User.findById as jest.Mock).mockReturnValue(query({ _id: "user-1", name: "Demo", phone: "9000000001", role: "unknown", isActive: true }));
    const response = await request(app).get("/api/v1/auth/me").set("Authorization", tokenFor("user-1"));
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe("SESSION_INVALIDATED");
  });

  it("passes database failures to centralized internal error handling", async () => {
    (User.findById as jest.Mock).mockImplementation(() => { throw new Error("database unavailable"); });
    const response = await request(app).get("/api/v1/auth/me").set("Authorization", tokenFor("user-1"));
    expect(response.status).toBe(500);
    expect(response.body).toEqual({
      success: false,
      error: { code: "INTERNAL_SERVER_ERROR", message: "An unexpected error occurred" },
    });
  });
});
