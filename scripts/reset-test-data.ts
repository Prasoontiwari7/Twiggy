import { config } from "../src/config";
import { Cart, Confirmation, connectDb, disconnectDb, Order, Token, User } from "../src/db";

async function main(): Promise<void> {
  if (!process.argv.includes("--yes")) {
    throw new Error("Refusing to reset test data without the --yes flag.");
  }

  const uri = config.mongoUri();
  if (!uri) throw new Error("MONGODB_URI is not set; cannot reset test data.");
  await connectDb(uri);

  const evalUsers = await User.find({ isEval: true }, { _id: 1 }).lean();
  const ids = evalUsers.map((user) => user._id);
  const [carts, confirmations, orders, tokens, users] = await Promise.all([
    Cart.deleteMany({ user: { $in: ids } }),
    Confirmation.deleteMany({ user: { $in: ids } }),
    Order.deleteMany({ user: { $in: ids } }),
    Token.deleteMany({ userId: { $in: ids } }),
    User.deleteMany({ _id: { $in: ids }, isEval: true }),
  ]);

  console.log(`Deleted carts: ${carts.deletedCount}`);
  console.log(`Deleted confirmations: ${confirmations.deletedCount}`);
  console.log(`Deleted orders: ${orders.deletedCount}`);
  console.log(`Deleted tokens: ${tokens.deletedCount}`);
  console.log(`Deleted eval users: ${users.deletedCount}`);
  await disconnectDb();
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
