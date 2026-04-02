const express = require("express");
const cors = require("cors");
require("dotenv").config();
const { MongoClient, ServerApiVersion, ObjectId } = require("mongodb");

const app = express();
const jwt = require('jsonwebtoken');
const admin = require("firebase-admin");
const port = process.env.PORT || 3000;

// Middleware
app.use(
  cors({
    origin: ["http://localhost:5173", "http://localhost:5174"],
    credentials: true,
  }),
);
app.use(express.json());

const logger = (req, res, next) => {
  console.log('logging info'); // FIX: typo corrected
  next();
};

// Firebase Admin
const serviceAccount = require("./smart-deals-d9336-firebase-adminsdk-fbsvc-8aab6103de.json");

admin.initializeApp({
  credential: admin.credential.cert(serviceAccount) // FIX: corrected 'credential'
});

// Firebase Token Verify
const verifyFireBaseToken = async (req, res, next) => {
  console.log('in the verify middleware', req.headers.authorization);

  if (!req.headers.authorization) {
    return res.status(401).send({ message: 'unauthorized access' });
  }

  const token = req.headers.authorization.split(' ')[1];

  if (!token) {
    return res.status(401).send({ message: 'unauthorized access' });
  }

  try {
    const userInfo = await admin.auth().verifyIdToken(token);
    req.user = userInfo; // FIX: store decoded user
    next();
  } catch (error) {
    console.log(error); // FIX: added error log
    return res.status(401).send({ message: 'unauthorized access' });
  }
};

// JWT Middleware
const verifyJWTToken = (req, res, next) => {
  console.log('in middleware', req.headers);

  const authorization = req.headers.authorization;

  if (!authorization) {
    return res.status(401).send({ message: 'unauthorized access' });
  }

  const token = authorization.split(' ')[1];

  if (!token) {
    return res.status(401).send({ message: 'unauthorized access' });
  }

  jwt.verify(token, process.env.JWT_SECRET, (err, decoded) => {
    if (err) {
      return res.status(401).send({ message: 'unauthorized access' });
    }

    req.token_email = decoded.email;
    next();
  });
};

// MongoDB
const uri = process.env.MONGO_URI; // FIX: moved to .env

const client = new MongoClient(uri, {
  serverApi: {
    version: ServerApiVersion.v1,
    strict: true,
    deprecationErrors: true,
  },
});

async function run() {
  try {
    await client.connect(); // FIX: added connection

    const db = client.db("smart_db");
    const productsCollection = db.collection("products");
    const bidsCollection = db.collection("bids");
    const userCollection = db.collection("users");

    // USERS
    app.post("/users", async (req, res) => {
      try {
        const user = req.body;
        const existingUser = await userCollection.findOne({ email: user.email });

        if (existingUser) {
          return res.send({ message: "User already exists", insertedId: null });
        }

        const result = await userCollection.insertOne({
          ...user,
          createdAt: new Date(),
          role: "user",
        });

        res.send(result);
      } catch (error) {
        res.status(500).send({ message: error.message });
      }
    });

    // JWT
    app.post('/getToken', (req, res) => {
      const loggedUser = req.body;
      const token = jwt.sign(loggedUser, process.env.JWT_SECRET, { expiresIn: '1h' });
      res.send({ token });
    });

    // PRODUCTS
    app.get("/products", async (req, res) => {
      try {
        const { email, search, sort } = req.query;
        let query = {};

        if (email) query.email = email;

        if (search) {
          query.title = { $regex: search, $options: "i" };
        }

        let options = {};
        if (sort === "asc") options = { sort: { price_min: 1 } };
        if (sort === "desc") options = { sort: { price_min: -1 } };

        const result = await productsCollection.find(query, options).toArray();
        res.send(result);
      } catch (error) {
        res.status(500).send({ message: error.message });
      }
    });

    app.get("/latest-products", async (req, res) => {
      try {
        const result = await productsCollection
          .find()
          .sort({ createdAt: -1 })
          .limit(6)
          .toArray();
        res.send(result);
      } catch (error) {
        res.status(500).send({ message: error.message });
      }
    });

    app.get("/products/:id", async (req, res) => {
      try {
        const result = await productsCollection.findOne({
          _id: new ObjectId(req.params.id),
        });
        res.send(result);
      } catch {
        res.status(400).send({ message: "Invalid product ID" });
      }
    });

    app.post("/products", async (req, res) => {
      try {
        const result = await productsCollection.insertOne(req.body);
        res.send(result);
      } catch (error) {
        res.status(500).send({ message: error.message });
      }
    });

    app.patch("/products/:id", async (req, res) => {
      try {
        const filter = { _id: new ObjectId(req.params.id) };
        const updated = req.body;

        const updateDoc = {
          $set: {
            title: updated.title,
            price_min: parseFloat(updated.price_min),
            price_max: parseFloat(updated.price_max),
            description: updated.description,
            category: updated.category,
            image: updated.image,
          },
        };

        const result = await productsCollection.updateOne(filter, updateDoc);
        res.send(result);
      } catch (error) {
        res.status(500).send({ message: error.message });
      }
    });

    app.delete("/products/:id", async (req, res) => {
      try {
        const result = await productsCollection.deleteOne({
          _id: new ObjectId(req.params.id),
        });
        res.send(result);
      } catch (error) {
        res.status(500).send({ message: error.message });
      }
    });

    // BIDS (protected)
    app.get('/bids', verifyJWTToken, async (req, res) => {
      const email = req.query.email;

      if (email !== req.token_email) {
        return res.status(403).send({ message: 'forbidden access' });
      }

      const result = await bidsCollection.find({ bidder_email: email }).toArray();
      res.send(result);
    });

    // FIX: added missing '/'
    app.get('/products/bids/:productId', async (req, res) => {
      const productId = req.params.productId;
      const result = await bidsCollection
        .find({ product: productId })
        .sort({ bids_price: -1 })
        .toArray();
      res.send(result);
    });

    app.post("/bids", async (req, res) => {
      try {
        const bid = req.body;

        const result = await bidsCollection.insertOne({
          ...bid,
          status: "pending",
          date: new Date(),
        });

        res.send(result);
      } catch (error) {
        res.status(500).send({ message: error.message });
      }
    });

    app.patch("/bids/:id", async (req, res) => {
      try {
        const result = await bidsCollection.updateOne(
          { _id: new ObjectId(req.params.id) },
          { $set: { status: req.body.status } }
        );
        res.send(result);
      } catch (error) {
        res.status(500).send({ message: error.message });
      }
    });

    app.delete('/bids/:id', async (req, res) => {
      const result = await bidsCollection.deleteOne({
        _id: new ObjectId(req.params.id),
      });
      res.send(result);
    });

    await client.db("admin").command({ ping: 1 });
    console.log("--- Successfully connected to MongoDB ---");

  } catch (error) {
    console.error("Critical MongoDB Error:", error);
  }
}

run().catch(console.dir);

app.get("/", (req, res) => {
  res.send("Smart Server is running properly");
});

app.listen(port, () => {
  console.log(`SmartDeals Server active on: ${port}`);
});