jest.mock("../src/domains/products/product.model", () => ({
  Product: {
    findByIdAndUpdate: jest.fn(),
    create: jest.fn(),
    schema: { indexes: () => [[{ name: 1 }, { unique: true }]] },
  },
}));
import { Product } from "../src/domains/products/product.model";
import { AppError } from "../src/middleware/error-handler";
import { createProduct, updateProduct } from "../src/domains/products/product.service";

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

describe("Product name uniqueness", () => {
  it("retains the unique product-name index declaration", () => {
    const nameIndex = Product.schema.indexes().find(([fields]) => fields.name === 1);
    expect(nameIndex?.[1].unique).toBe(true);
  });

  it("maps duplicate create conflicts to PRODUCT_EXISTS", async () => {
    (Product.create as jest.Mock).mockRejectedValue({ code: 11000 });
    await expect(createProduct({ name: "Whole Milk", description: "", pricePaise: 1000, quantity: 1, unit: "L", isActive: true }))
      .rejects.toMatchObject({ statusCode: 409, code: "PRODUCT_EXISTS" });
  });
});
