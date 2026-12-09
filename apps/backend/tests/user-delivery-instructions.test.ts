import { User } from "../src/domains/users/user.model";
import { getConsumerDeliveryInstructions } from "../src/domains/users/user.service";

describe("consumer delivery instruction reads", () => {
  afterEach(() => jest.restoreAllMocks());

  it("queries only the authenticated active consumer and returns saved fields", async () => {
    const query = {
      select: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue({ address: "14 Demo Street", deliveryInstructions: "Call at gate" }),
    };
    const findOne = jest.spyOn(User, "findOne").mockReturnValue(query as never);

    await expect(getConsumerDeliveryInstructions("507f1f77bcf86cd799439011")).resolves.toEqual({
      address: "14 Demo Street",
      deliveryInstructions: "Call at gate",
    });
    expect(findOne).toHaveBeenCalledWith({ _id: "507f1f77bcf86cd799439011", role: "consumer", isActive: true });
    expect(query.select).toHaveBeenCalledWith("address deliveryInstructions");
  });

  it("omits empty fields and returns the same shape as clearing instructions", async () => {
    const query = {
      select: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue({ address: "", deliveryInstructions: "  " }),
    };
    jest.spyOn(User, "findOne").mockReturnValue(query as never);
    await expect(getConsumerDeliveryInstructions("507f1f77bcf86cd799439011")).resolves.toEqual({});
  });

  it("does not return another role's record as consumer instructions", async () => {
    const query = { select: jest.fn().mockReturnThis(), lean: jest.fn().mockResolvedValue(null) };
    jest.spyOn(User, "findOne").mockReturnValue(query as never);
    await expect(getConsumerDeliveryInstructions("507f1f77bcf86cd799439012"))
      .rejects.toMatchObject({ statusCode: 404, code: "NOT_FOUND" });
  });
});
