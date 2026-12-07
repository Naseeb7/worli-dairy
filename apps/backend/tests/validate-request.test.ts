import express, { Router } from "express";
import request from "supertest";
import { z } from "zod";
import { errorHandler, notFoundHandler } from "../src/middleware/error-handler";
import { getValidated, validateRequest } from "../src/middleware/validate-request";

const schema = z.object({
  body: z.object({
    phone: z.string().regex(/^[+()\d\s-]{10,20}$/).transform((value) => value.replace(/\D/g, "")),
    label: z.string().trim().default("default label"),
  }),
  params: z.object({ id: z.string().transform((value) => value.toUpperCase()) }),
  query: z.object({ page: z.coerce.number().default(1) }),
});

type ParsedInput = z.output<typeof schema>;

function createValidationTestApp() {
  const app = express();
  const router = Router();
  app.use(express.json());
  router.post("/:id", validateRequest(schema), (req, res) => {
    res.status(200).json({ success: true, data: getValidated<ParsedInput>(req) });
  });
  app.use(router);
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

describe("validateRequest parsed data", () => {
  const app = createValidationTestApp();

  it("makes transformed and defaulted body, params, and query values available to handlers", async () => {
    const response = await request(app)
      .post("/abc?page=3")
      .send({ phone: "+1 (234) 567-8900", label: "  demo  " });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      success: true,
      data: {
        body: { phone: "12345678900", label: "demo" },
        params: { id: "ABC" },
        query: { page: 3 },
      },
    });
  });

  it("provides schema defaults for omitted values", async () => {
    const response = await request(app).post("/abc").send({ phone: "1234567890" });

    expect(response.status).toBe(200);
    expect(response.body.data).toEqual({
      body: { phone: "1234567890", label: "default label" },
      params: { id: "ABC" },
      query: { page: 1 },
    });
  });

  it("preserves centralized validation error responses for invalid input", async () => {
    const response = await request(app).post("/abc?page=nope").send({ phone: "123" });

    expect(response.status).toBe(400);
    expect(response.body.success).toBe(false);
    expect(response.body.error).toMatchObject({
      code: "VALIDATION_ERROR",
      message: "Request validation failed",
    });
    expect(response.body.error.details).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: ["body", "phone"] }),
      expect.objectContaining({ path: ["query", "page"] }),
    ]));
  });
});

