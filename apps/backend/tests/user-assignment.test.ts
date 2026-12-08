import { User } from "../src/domains/users/user.model";
import { assignRiderToConsumer } from "../src/domains/users/user.service";

describe("consumer rider assignment", () => {
  afterEach(() => jest.restoreAllMocks());

  it("assigns only an active rider to a consumer", async () => {
    const riderQuery = { select: jest.fn().mockReturnThis(), lean: jest.fn().mockResolvedValue({ _id: "507f1f77bcf86cd799439012" }) };
    const consumerQuery = {
      select: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue({ _id: "507f1f77bcf86cd799439011", name: "Consumer", role: "consumer", assignedRiderId: "507f1f77bcf86cd799439012" }),
    };
    jest.spyOn(User, "findOne").mockReturnValue(riderQuery as never);
    const update = jest.spyOn(User, "findOneAndUpdate").mockReturnValue(consumerQuery as never);

    await expect(assignRiderToConsumer("507f1f77bcf86cd799439011", "507f1f77bcf86cd799439012"))
      .resolves.toMatchObject({ id: "507f1f77bcf86cd799439011", assignedRiderId: "507f1f77bcf86cd799439012" });
    expect(User.findOne).toHaveBeenCalledWith({ _id: "507f1f77bcf86cd799439012", role: "rider", isActive: true });
    expect(update).toHaveBeenCalledWith(
      { _id: "507f1f77bcf86cd799439011", role: "consumer" },
      { $set: { assignedRiderId: "507f1f77bcf86cd799439012" } },
      { returnDocument: "after", runValidators: true },
    );
  });

  it("rejects inactive or non-rider assignments and can clear a mapping", async () => {
    jest.spyOn(User, "findOne").mockReturnValue({ select: jest.fn().mockReturnThis(), lean: jest.fn().mockResolvedValue(null) } as never);
    await expect(assignRiderToConsumer("507f1f77bcf86cd799439011", "507f1f77bcf86cd799439012"))
      .rejects.toMatchObject({ statusCode: 404, code: "RIDER_NOT_FOUND" });

    const consumerQuery = {
      select: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue({ _id: "507f1f77bcf86cd799439011", name: "Consumer", role: "consumer" }),
    };
    jest.spyOn(User, "findOneAndUpdate").mockReturnValue(consumerQuery as never);
    await expect(assignRiderToConsumer("507f1f77bcf86cd799439011", null))
      .resolves.toMatchObject({ id: "507f1f77bcf86cd799439011" });
    expect(User.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: "507f1f77bcf86cd799439011", role: "consumer" },
      { $unset: { assignedRiderId: 1 } },
      { returnDocument: "after", runValidators: true },
    );
  });
});
