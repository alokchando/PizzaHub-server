import express from "express";
import cors from "cors";
import { MongoClient, ObjectId } from "mongodb";
import "dotenv/config";
import { fromNodeHeaders } from "better-auth/node";

const app = express();
const port = 3001;

// Middleware
app.use(
  cors({
    origin: "http://localhost:3000",
    credentials: true,
  }),
);
app.use(express.json());

// MongoDB connection
const client = new MongoClient(process.env.MONGO_URI);

await client.connect();
console.log("Successfully connected to MongoDB!");

// Database and collection
const dataBase = client.db("pizzahubdb");
const users = dataBase.collection("user");
const menuItemsCollection = dataBase.collection("allItems");
const ordersCollection = dataBase.collection("orders");

// Home route
app.get("/", (req, res) => {
  res.send("Hello World!");
});

// Get all users
app.get("/users", async (req, res) => {
  try {
    const result = await users.find({}).toArray();
    res.send(result);
  } catch (error) {
    res.status(500).send({ message: "Server error" });
  }
});


// Add Menu Item
app.post("/menu-items", async (req, res) => {
  try {
    const {
      vendorId,
      itemName,
      category,
      description,
      price,
      location,
      image,
    } = req.body;

    // Validate required fields
    if (
      !vendorId ||
      !itemName?.trim() ||
      !category ||
      !description?.trim() ||
      !location?.trim() ||
      !image
    ) {
      return res.status(400).send({
        success: false,
        message: "Please provide all required fields",
      });
    }

    // Validate vendor ID
    if (!ObjectId.isValid(vendorId)) {
      return res.status(400).send({
        success: false,
        message: "Invalid vendor ID",
      });
    }

    // Check vendor
    const vendor = await users.findOne({
      _id: new ObjectId(vendorId),
      role: "vendor",
    });

    if (!vendor) {
      return res.status(404).send({
        success: false,
        message: "Vendor not found",
      });
    }

    // Check if vendor is blocked
    if (vendor.isBlocked) {
      return res.status(403).send({
        success: false,
        message: "Your account is blocked. You cannot add menu items.",
      });
    }

    // FREE PLAN: Maximum 3 menu items
    if (vendor.subscriptionPlan !== "premium") {
      const totalItems = await menuItemsCollection.countDocuments({
        vendorId: new ObjectId(vendorId),
      });

      if (totalItems >= 3) {
        return res.status(403).send({
          success: false,
          message:
            "Free vendors can only add 3 menu items. Upgrade to Premium for unlimited items.",
          limitReached: true,
          totalItems,
        });
      }
    }

    // Validate price
    const menuPrice = Number(price);

    if (!Number.isFinite(menuPrice) || menuPrice <= 0) {
      return res.status(400).send({
        success: false,
        message: "Invalid price",
      });
    }

    // Create menu item
    const newMenuItem = {
      vendorId: new ObjectId(vendorId),
      itemName: itemName.trim(),
      category,
      description: description.trim(),
      price: menuPrice,
      location: location.trim(),
      image,
      status: "pending",
      isActive: true,
      createdAt: new Date(),
    };

    const result = await menuItemsCollection.insertOne(newMenuItem);

    res.status(201).send({
      success: true,
      message: "Menu item submitted successfully",
      insertedId: result.insertedId,
    });
  } catch (error) {
    console.error(error);

    res.status(500).send({
      success: false,
      message: "Something went wrong",
    });
  }
});


// Get all menu items
app.get("/menu-items", async (req, res) => {
  const result = await menuItemsCollection.find().toArray();
  res.send(result);
});

// Delete menu item
app.delete("/menu-items/:id", async (req, res) => {
  try {
    const { id } = req.params;

    const filter = ObjectId.isValid(id)
      ? { _id: new ObjectId(id) }
      : { _id: id };

    const result = await menuItemsCollection.deleteOne(filter);

    res.send({ message: "Menu item deleted successfully" });
  } catch (error) {
    res.status(500).send({ message: "Failed to delete menu item" });
  }
});

// Approve or Reject Menu Item
app.patch("/menu-items/:id/status", async (req, res) => {
  try {
    const { id } = req.params;
    const { status } = req.body;

    // Only allow approved or rejected
    if (!["approved", "rejected"].includes(status)) {
      return res.status(400).send({
        message: "Invalid status",
      });
    }

    const result = await menuItemsCollection.updateOne(
      { _id: new ObjectId(id) },
      {
        $set: {
          status: status,
        },
      },
    );

    if (result.matchedCount === 0) {
      return res.status(404).send({
        message: "Menu item not found",
      });
    }

    res.send({
      success: true,
      message: `Menu item ${status} successfully`,
    });
  } catch (error) {
    res.status(500).send({
      message: "Failed to update menu item",
    });
  }
});

// Activate / Deactivate Menu Item
app.patch("/menu-items/:id/active", async (req, res) => {
  try {
    const { id } = req.params;
    const { isActive } = req.body;

    if (!ObjectId.isValid(id)) {
      return res.status(400).send({
        message: "Invalid menu item ID",
      });
    }

    if (typeof isActive !== "boolean") {
      return res.status(400).send({
        message: "isActive must be true or false",
      });
    }

    const result = await menuItemsCollection.updateOne(
      { _id: new ObjectId(id) },
      {
        $set: { isActive },
      },
    );

    if (result.matchedCount === 0) {
      return res.status(404).send({
        message: "Menu item not found",
      });
    }

    res.send({
      success: true,
      message: `Menu item ${
        isActive ? "activated" : "deactivated"
      } successfully`,
    });
  } catch (error) {
    console.error(error);

    res.status(500).send({
      message: "Failed to update menu item",
    });
  }
});

// Get approved and active menu items
app.get("/menu", async (req, res) => {
  try {
    const { search, category, location } = req.query;

    const query = {
      status: { $in: ["approved", "Approved"] },
      isActive: true,
    };

    // Search by item name
    if (search) {
      query.name = {
        $regex: search,
        $options: "i",
      };
    }

    // Filter by category
    if (category && category !== "all") {
      query.category = category;
    }

    // Filter by location
    if (location && location !== "all") {
      query.location = location;
    }

    const items = await menuItemsCollection
      .find(query)
      .sort({ _id: -1 })
      .toArray();

    res.send(items);
  } catch (error) {
    console.error(error);

    res.status(500).send({
      message: "Failed to fetch menu items",
    });
  }
});

// Get single menu item by ID
app.get("/menu-items/:id", async (req, res) => {
  try {
    const { id } = req.params;

    if (!ObjectId.isValid(id)) {
      return res.status(400).send({ message: "Invalid item ID" });
    }

    const item = await menuItemsCollection.findOne({
      _id: new ObjectId(id),
    });

    if (!item) {
      return res.status(404).send({ message: "Menu item not found" });
    }

    res.send(item);
  } catch (error) {
    console.error(error);
    res.status(500).send({ message: "Failed to fetch menu item" });
  }
});

// create order
app.post("/orders", async (req, res) => {
  try {
    const {
      itemId,
      customerId,
      deliveryDate,
      deliveryAddress,
      message,
      customerEmail,
      itemName,
      img,
    } = req.body;

    // Check customer
    const customer = await users.findOne({
      _id: new ObjectId(customerId),
    });

    if (!customer) {
      return res.status(404).send({
        message: "Customer not found",
      });
    }

    // Check if customer is blocked
    if (customer.isBlocked) {
      return res.status(403).send({
        message: "Your account is blocked. You cannot place orders.",
      });
    }

    // Find approved menu item
    const item = await menuItemsCollection.findOne({
      _id: new ObjectId(itemId),
      status: { $in: ["approved", "Approved"] },
      isActive: true,
    });

    if (!item) {
      return res.status(404).send({
        message: "Menu item not found or unavailable",
      });
    }

    // Create order
    const newOrder = {
      itemId: item._id.toString(),
      vendorId: item.vendorId,
      customerEmail,
      customerId,
      deliveryDate,
      deliveryAddress: deliveryAddress.trim(),
      message: message?.trim() || "",
      status: "pending",
      createdAt: new Date(),
      itemName,
      img,
    };

    const result = await ordersCollection.insertOne(newOrder);

    res.status(201).send({
      message: "Order placed successfully",
      orderId: result.insertedId,
    });
  } catch (error) {
    console.error(error);

    res.status(500).send({
      message: "Failed to place order",
    });
  }
});

// Delete pending order
app.delete("/orders/:id", async (req, res) => {
  try {
    const { id } = req.params;
    const { customerId } = req.body;

    const result = await ordersCollection.deleteOne({
      _id: new ObjectId(id),
      customerId: customerId,
      status: "pending",
    });

    res.send({
      success: true,
      message: "Order deleted successfully",
    });
  } catch (error) {
    console.error("Delete order error:", error);

    res.status(500).send({
      message: "Failed to delete order",
    });
  }
});

// Get customer's orders
app.get("/my-orders/:email", async (req, res) => {
  try {
    const { email } = req.params;

    const orders = await ordersCollection
      .find({ customerEmail: email })
      .sort({ createdAt: -1 })
      .toArray();

    res.send(orders);
  } catch (error) {
    res.status(500).send({ message: "Failed to fetch orders" });
  }
});

// Get customer's pending order for a menu item
app.get("/orders/pending", async (req, res) => {
  try {
    const { itemId, customerId } = req.query;

    if (!itemId || !customerId) {
      return res.status(400).json({
        message: "itemId and customerId are required",
      });
    }

    const order = await ordersCollection.findOne({
      itemId,
      customerId,
      status: "pending",
    });

    // Return JSON null if no pending order exists
    res.json(order);
  } catch (error) {
    console.error("Check pending order error:", error);

    res.status(500).json({
      message: "Failed to check pending order",
    });
  }
});

// block option for admin
app.patch("/users/:id/block", async (req, res) => {
  try {
    const { id } = req.params;
    const { isBlocked } = req.body;

    if (typeof isBlocked !== "boolean") {
      return res.status(400).send({
        message: "Invalid block status",
      });
    }

    const result = await users.updateOne(
      { _id: new ObjectId(id) },
      {
        $set: {
          isBlocked,
          updatedAt: new Date(),
        },
      },
    );

    if (result.matchedCount === 0) {
      return res.status(404).send({
        message: "User not found",
      });
    }

    res.send({
      message: isBlocked
        ? "User blocked successfully"
        : "User unblocked successfully",
    });
  } catch (error) {
    res.status(500).send({
      message: "Server error",
    });
  }
});

// Get vendor orders
app.get("/vendor-orders/:vendorId", async (req, res) => {
  try {
    const { vendorId } = req.params;

    if (!ObjectId.isValid(vendorId)) {
      return res.status(400).send({
        message: "Invalid vendor ID",
      });
    }

    const orders = await ordersCollection
      .find({
        vendorId: new ObjectId(vendorId),
      })
      .sort({ createdAt: -1 })
      .toArray();

    res.send(orders);
  } catch (error) {
    res.status(500).send({
      message: "Failed to fetch orders",
    });
  }
});

// accept or reject
app.patch("/vendor-orders/:id", async (req, res) => {
  try {
    const { id } = req.params;
    const { vendorId, status } = req.body;

    if (!ObjectId.isValid(id) || !ObjectId.isValid(vendorId)) {
      return res.status(400).send({
        message: "Invalid ID",
      });
    }

    if (!["accepted", "rejected"].includes(status)) {
      return res.status(400).send({
        message: "Invalid order status",
      });
    }

    const result = await ordersCollection.updateOne(
      {
        _id: new ObjectId(id),
        vendorId: new ObjectId(vendorId),
        status: "pending",
      },
      {
        $set: {
          status,
          updatedAt: new Date(),
        },
      },
    );

    if (result.matchedCount === 0) {
      return res.status(404).send({
        message: "Order not found or already processed",
      });
    }

    res.send({
      success: true,
      message: `Order ${status} successfully`,
    });
  } catch (error) {
    res.status(500).send({
      message: "Failed to update order",
    });
  }
});

// Customer Orders Overview by Email
app.get("/orders-overview/:email", async (req, res) => {
  try {
    const email = req.params.email;

    const orders = await ordersCollection
      .find({ customerEmail: email })
      .sort({ createdAt: -1 })
      .toArray();

    const pendingOrders = orders.filter((order) => order.status === "pending");

    res.send({
      total: orders.length,
      pending: pendingOrders.length,
      accepted: orders.filter((order) => order.status === "accepted").length,
      rejected: orders.filter((order) => order.status === "rejected").length,
      pendingOrders,
    });
  } catch (error) {
    console.error(error);
    res.status(500).send({
      message: "Failed to fetch orders overview",
    });
  }
});

// add vendor overview
app.get("/vendor-dashboard/:vendorId", async (req, res) => {
  try {
    const { vendorId } = req.params;

    if (!ObjectId.isValid(vendorId)) {
      return res.status(400).send({ message: "Invalid vendor ID" });
    }

    const vendorObjectId = new ObjectId(vendorId);

    // Match both string and ObjectId vendor IDs
    const vendorFilter = {
      $or: [{ vendorId: vendorObjectId }, { vendorId: vendorId }],
    };

    const [totalMenuItems, activeMenuItems, pendingOrders, acceptedOrders] =
      await Promise.all([
        menuItemsCollection.countDocuments(vendorFilter),

        menuItemsCollection.countDocuments({
          ...vendorFilter,
          status: { $in: ["Active", "active", "Approved", "approved"] },
          isActive: { $ne: false },
        }),

        ordersCollection.countDocuments({
          ...vendorFilter,
          status: { $regex: /^pending$/i },
        }),

        ordersCollection.countDocuments({
          ...vendorFilter,
          status: { $regex: /^accepted$/i },
        }),
      ]);

    res.send({
      totalMenuItems,
      activeMenuItems,
      pendingOrders,
      acceptedOrders,
    });
  } catch (error) {
    console.error("Vendor dashboard error:", error);

    res.status(500).send({
      message: "Failed to fetch vendor dashboard statistics",
    });
  }
});

// Get vendor's own menu items
app.get("/menu-items/vendor/:vendorId", async (req, res) => {
  try {
    const { vendorId } = req.params;

    if (!ObjectId.isValid(vendorId)) {
      return res.status(400).send({ message: "Invalid vendor ID" });
    }

    const items = await menuItemsCollection
      .find({ vendorId: new ObjectId(vendorId) })
      .sort({ createdAt: -1 })
      .toArray();

    res.status(200).send(items);
  } catch (error) {
    console.error(error);
    res.status(500).send({ message: "Failed to fetch menu items" });
  }
});

// Get single menu item
app.get("/menu-items/:id", async (req, res) => {
  try {
    const { id } = req.params;

    if (!ObjectId.isValid(id)) {
      return res.status(400).send({ message: "Invalid item ID" });
    }

    const item = await menuItemsCollection.findOne({
      _id: new ObjectId(id),
    });

    if (!item) {
      return res.status(404).send({ message: "Menu item not found" });
    }

    res.status(200).send(item);
  } catch (error) {
    console.error(error);
    res.status(500).send({ message: "Failed to fetch menu item" });
  }
});

// Update menu item
app.put("/menu-items/:id", async (req, res) => {
  try {
    const { id } = req.params;

    const {
      vendorId,
      itemName,
      category,
      description,
      price,
      location,
      image,
    } = req.body;

    if (!ObjectId.isValid(id) || !ObjectId.isValid(vendorId)) {
      return res.status(400).send({ message: "Invalid ID" });
    }

    if (
      !itemName?.trim() ||
      !category?.trim() ||
      !description?.trim() ||
      !location?.trim() ||
      !image?.trim() ||
      price === undefined ||
      !Number.isFinite(Number(price)) ||
      Number(price) <= 0
    ) {
      return res.status(400).send({
        message: "Please provide valid menu item details",
      });
    }

    const result = await menuItemsCollection.updateOne(
      {
        _id: new ObjectId(id),
        vendorId: new ObjectId(vendorId),
      },
      {
        $set: {
          itemName: itemName.trim(),
          category: category.trim(),
          description: description.trim(),
          price: Number(price),
          location: location.trim(),
          image: image.trim(),
          updatedAt: new Date(),
        },
      },
    );

    if (!result.matchedCount) {
      return res.status(404).send({ message: "Menu item not found" });
    }

    res.status(200).send({
      message: "Menu item updated successfully",
    });
  } catch (error) {
    console.error(error);
    res.status(500).send({ message: "Failed to update menu item" });
  }
});

// Delete menu item
app.delete("/menu-items/:id", async (req, res) => {
  try {
    const { id } = req.params;
    const { vendorId } = req.body;

    if (!ObjectId.isValid(id) || !ObjectId.isValid(vendorId)) {
      return res.status(400).send({ message: "Invalid ID" });
    }

    const result = await menuItemsCollection.deleteOne({
      _id: new ObjectId(id),
      vendorId: new ObjectId(vendorId),
    });

    if (!result.deletedCount) {
      return res.status(404).send({ message: "Menu item not found" });
    }

    res.status(200).send({
      message: "Menu item deleted successfully",
    });
  } catch (error) {
    console.error(error);
    res.status(500).send({ message: "Failed to delete menu item" });
  }
});

// Update item availability
app.patch("/menu-items/:id/availability", async (req, res) => {
  try {
    const { id } = req.params;
    const { vendorId, isActive } = req.body;

    if (!ObjectId.isValid(id) || !ObjectId.isValid(vendorId)) {
      return res.status(400).send({ message: "Invalid ID" });
    }

    if (typeof isActive !== "boolean") {
      return res.status(400).send({
        message: "isActive must be true or false",
      });
    }

    const result = await menuItemsCollection.updateOne(
      {
        _id: new ObjectId(id),
        vendorId: new ObjectId(vendorId),
        status: "approved",
      },
      {
        $set: {
          isActive,
          updatedAt: new Date(),
        },
      },
    );

    if (!result.matchedCount) {
      return res.status(404).send({
        message: "Approved menu item not found",
      });
    }

    res.status(200).send({
      message: "Availability updated successfully",
      isActive,
    });
  } catch (error) {
    console.error(error);
    res.status(500).send({
      message: "Failed to update availability",
    });
  }
});

// Get customer menu items
app.get("/menu-items", async (req, res) => {
  try {
    const items = await menuItemsCollection
      .find({
        status: "approved",
        isActive: true,
      })
      .sort({ createdAt: -1 })
      .toArray();

    res.status(200).send(items);
  } catch (error) {
    console.error(error);
    res.status(500).send({
      message: "Failed to fetch menu items",
    });
  }
});

// Update user profile
app.patch("/users/profile", async (req, res) => {
  try {
    const { userId, name, businessName } = req.body;

    console.log("Received userId:", userId);

    if (!userId) {
      return res.status(400).send({ message: "User ID is missing" });
    }

    if (!ObjectId.isValid(userId)) {
      return res.status(400).send({ message: "Invalid MongoDB ObjectId" });
    }

    if (typeof name !== "string" || !name.trim()) {
      return res.status(400).send({
        message: "Name is required",
      });
    }

    // Find user
    const user = await users.findOne({
      _id: new ObjectId(userId),
    });

    if (!user) {
      return res.status(404).send({
        message: "User not found",
      });
    }

    // Only update allowed fields
    const updateData = {
      name: name.trim(),
      updatedAt: new Date(),
    };

    // Only vendors can update business name
    if (user.role === "vendor") {
      updateData.businessName =
        typeof businessName === "string"
          ? businessName.trim()
          : user.businessName || "";
    }

    const result = await users.updateOne(
      { _id: new ObjectId(userId) },
      {
        $set: updateData,
      },
    );

    if (!result.matchedCount) {
      return res.status(404).send({
        message: "User not found",
      });
    }

    const updatedUser = await users.findOne(
      { _id: new ObjectId(userId) },
      {
        projection: {
          password: 0,
        },
      },
    );

    res.send({
      success: true,
      message: "Profile updated successfully",
      user: updatedUser,
    });
  } catch (error) {
    console.error("Profile update error:", error);

    res.status(500).send({
      message: "Failed to update profile",
    });
  }
});


// Get Featured Menu Items from Premium Vendors
app.get("/featured-menu-items", async (req, res) => {
  try {
    // Get approved and active menu items
    const allItems = await menuItemsCollection
      .find({
        status: { $in: ["approved", "Approved"] },
        isActive: true,
      })
      .sort({ createdAt: -1 })
      .toArray();

    const featuredItems = [];

    // Check each item's vendor
    for (const item of allItems) {
      if (!item.vendorId || !ObjectId.isValid(item.vendorId.toString())) {
        continue;
      }

      const vendor = await users.findOne({
        _id: new ObjectId(item.vendorId.toString()),
        role: "vendor",
        isBlocked: { $ne: true },
        subscriptionPlan: "premium",
      });

      // Only include items from Premium vendors
      if (vendor) {
        featuredItems.push({
          ...item,
          vendor: {
            _id: vendor._id,
            name: vendor.name,
            email: vendor.email,
            image: vendor.image,
            businessName: vendor.businessName,
            subscriptionPlan: vendor.subscriptionPlan,
          },
        });
      }

      // Maximum 8 featured items
      if (featuredItems.length >= 8) {
        break;
      }
    }

    res.status(200).send(featuredItems);
  } catch (error) {
    console.error("Featured menu items error:", error);

    res.status(500).send({
      message: "Failed to fetch featured menu items",
      error: error.message,
    });
  }
});

// admin overview

app.get("/admin/overview", async (req, res) => {
  try {
    const usersCollection = dataBase.collection("user");
    const itemsCollection = dataBase.collection("allItems");

    const [
      totalUsers,
      totalVendors,
      totalCustomers,
      totalMenuItems,
      pendingMenuItems,
    ] = await Promise.all([
      usersCollection.countDocuments(),
      usersCollection.countDocuments({ role: "vendor" }),
      usersCollection.countDocuments({ role: "customer" }),
      itemsCollection.countDocuments(),
      itemsCollection.countDocuments({
        status: { $in: ["pending", "Pending"] },
      }),
    ]);

    res.send({
      success: true,
      totalUsers: totalUsers - 1,
      totalVendors,
      totalCustomers,
      totalMenuItems,
      pendingMenuItems,
      totalTransactions: 0,
    });
  } catch (error) {

    res.status(500).send({
      success: false,
      message: error.message,
    });
  }
});


app.get("/admin/transactions", async (req, res) => {
  try {
    const vendors = await users
      .find({
        role: "vendor",
        subscriptionPlan: "premium",
      })
      .project({
        name: 1,
        email: 1,
        businessName: 1,
        subscriptionPlan: 1,
      })
      .sort({ updatedAt: -1 })
      .toArray();

    const transactions = vendors.map((vendor) => ({
      _id: vendor._id,
      vendorName: vendor.name,
      vendorEmail: vendor.email,
      businessName: vendor.businessName || "N/A",
      subscriptionPlan: vendor.subscriptionPlan,
      paymentType: "One-time payment",
      amount: 9.99,
      currency: "USD",
    }));

    res.status(200).send({
      success: true,
      transactions,
    });
  } catch (error) {
    console.error("Admin transactions error:", error);

    res.status(500).send({
      success: false,
      message: "Failed to fetch transactions",
    });
  }
});



// Start server
app.listen(port, () => {
  console.log(`Server running on port ${port}`);
});
