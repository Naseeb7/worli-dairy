jest.mock("../src/domains/products/product.model", () => ({ Product: { findByIdAndUpdate: jest.fn() } }));
import { Product } from "../src/domains/products/product.model";
import { AppError } from "../src/middleware/error-handler";
import { updateProduct } from "../src/domains/products/product.service";

describe("updateProduct", () => {
  it("maps duplicate name conflicts to PRODUCT_EXISTS with HTTP 409", async () => {
    (Product.findByIdAndUpdate as jest.Mock).mockRejectedValue({ code: 11000 });

    await expect(updateProduct("product-id", { name: "Whole Milk" })).rejects.toMatchObject({
      statusCode: 409,
      code: "PRODUCT_EXISTS",
      message: "A product with this name already exists",
    });
  });

  it("preserves unrelated database errors", async () => {
    const databaseError = new Error("database unavailable");
    (Product.findByIdAndUpdate as jest.Mock).mockRejectedValue(databaseError);

    await expect(updateProduct("product-id", { name: "Whole Milk" })).rejects.toBe(databaseError);
  });

  it("continues to return not found when the product does not exist", async () => {
    (Product.findByIdAndUpdate as jest.Mock).mockResolvedValue(null);

    await expect(updateProduct("product-id", { name: "Whole Milk" })).rejects.toMatchObject({
      statusCode: 404,
      code: "PRODUCT_NOT_FOUND",
    } satisfies Partial<AppError>);
  });
});
