import request from "supertest";
import { Router } from "express";
import { z } from "zod";
import { createApp } from "../src/app";
import { AppError } from "../src/middleware/error-handler";
import { validateRequest } from "../src/middleware/validate-request";

const testRoutes = Router();
testRoutes.post("/test-validation", validateRequest(z.object({ body: z.object({ count: z.number() }) })), (_req, res) => {
  res.json({ success: true, data: null });
});
testRoutes.get("/test-app-error", () => { throw new AppError(409, "CONFLICT", "Already exists"); });
testRoutes.get("/test-unexpected-error", () => { throw new Error("database password leaked"); });

const app = createApp(testRoutes);

describe("API foundation", () => {
  it("preserves the health endpoint", async () => {
    const response = await request(app).get("/health");
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: "ok", service: "worli-dairy-api" });
  });

  it("serves the versioned API health route using the success envelope", async () => {
    const response = await request(app).get("/api/v1/health");
    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      success: true,
      data: { status: "ok", service: "worli-dairy-api" },
    });
  });

  it("returns a consistent not found error", async () => {
    const response = await request(app).get("/api/v1/missing");
    expect(response.status).toBe(404);
    expect(response.body).toEqual({
      success: false,
      error: { code: "NOT_FOUND", message: "Route GET /api/v1/missing not found" },
    });
  });

  it("returns validation errors through centralized handling", async () => {
    const response = await request(app).post("/api/v1/test-validation").send({ count: "bad" });
    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      success: false,
      error: {
        code: "VALIDATION_ERROR",
        message: "Request validation failed",
        details: [{ path: ["body", "count"], message: expect.any(String) }],
      },
    });
  });

  it("returns known application errors with their status", async () => {
    const response = await request(app).get("/api/v1/test-app-error");
    expect(response.status).toBe(409);
    expect(response.body).toEqual({ success: false, error: { code: "CONFLICT", message: "Already exists" } });
  });

  it("hides unexpected server error details", async () => {
    const response = await request(app).get("/api/v1/test-unexpected-error");
    expect(response.status).toBe(500);
    expect(response.body).toEqual({
      success: false,
      error: { code: "INTERNAL_SERVER_ERROR", message: "An unexpected error occurred" },
    });
  });
});
