// server.js
const express = require("express");
const fs = require("fs");
const path = require("path");
const cors = require("cors");
const multer = require("multer");
const os = require("os");
const { MongoClient, ObjectId } = require("mongodb");

const app = express();
const PORT = process.env.PORT || 4548;

app.use(cors());
app.use(express.json());

// ================= PATHS =================
const UPLOAD_DIR = path.join(process.cwd(), "uploads");

// Ensure uploads dir exists
if (!fs.existsSync(UPLOAD_DIR)) {
  fs.mkdirSync(UPLOAD_DIR);
}

//a global phone number
let _numberToRead='+256700123456';

// ================= MONGODB CONFIG =================
const MONGO_URI = "mongodb://localhost:27017";
const DB_NAME = "casesDB";

let db, caseCollection, dynamicDataCollection;

async function connectMongo() {
  const client = new MongoClient(MONGO_URI);
  await client.connect();
  console.log("Connected to MongoDB");
  db = client.db(DB_NAME);
  caseCollection = db.collection("cases");
  dynamicDataCollection = db.collection("dynamicData");

  // Ensure dynamicData document exists
  const exists = await dynamicDataCollection.findOne({ _id: "dynamicData" });
  if (!exists) {
    await dynamicDataCollection.insertOne({
      _id: "dynamicData",
      serverActive: true,
      lastForgeryAttempt: new Date(),
      adminDetails: { name: "Default Admin" },
    });
  }
}

function getNumberToRead(){
return _numberToRead;
}

function setNumberToRead(value){
  return _numberToRead=value;
  }

async function getDynamicData() {
  return await dynamicDataCollection.findOne({ _id: "dynamicData" });
}

async function updateDynamicData(update) {
  await dynamicDataCollection.updateOne({ _id: "dynamicData" }, { $set: update });
}

// ================= MULTER CONFIG =================
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOAD_DIR),
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + "-" + Math.round(Math.random() * 1e9);
    cb(null, uniqueSuffix + path.extname(file.originalname));
  },
});
const upload = multer({ storage });

// ================= API ENDPOINTS =================

// Health check
app.get("/admin/ping", (req, res) => {
  res.json({ status: 200, serverActive: true });
});

// Get Redux state (dynamicData + all forgeries)
app.get("/admin/get-redux-object", async (req, res) => {
  const dynamicData = await getDynamicData();
  const cases = await caseCollection.find({}).toArray();
  res.json({ status: 200,
     data:{dynamicData:{
      adminDetails:{},
      forgeries:cases,
      serverActive:true,
      lastForgeryAttempt:""
     } }});
});

// Get KYC or Swap data
app.get("/admin/get-kyc-data", async (req, res) => {
  console.log('retrieving kyc data....');
  const cases = await caseCollection.find({ type: "kyc" }).toArray();
  res.json({ status: 200, data: cases });
});

app.get("/admin/get-data-count", async (req, res) => {
  console.log('retrieving data count....');
  const cases = await caseCollection.find().toArray();
  res.json({ status: 200, data: cases.length });
});


app.get("/admin/get-number-to-read", async (req, res) => {
  console.log('retrieving number....');
  res.json({ status: 200, data: _numberToRead });
});


app.get("/admin/get-swap-data", async (req, res) => {
  console.log('retrieving swap data....');
  const cases = await caseCollection.find({ type: "swap" }).toArray();
  res.json({ status: 200, data: cases });
});

// Update lastForgeryAttempt
app.post("/admin/update-last-forgery-attempt", async (req, res) => {
  const { timestamp } = req.body;
  if (!timestamp) return res.status(400).json({ error: "Timestamp is required" });

  await updateDynamicData({ lastForgeryAttempt: new Date(timestamp) });
  res.json({ success: true, lastForgeryAttempt: timestamp });
});


app.post("/admin/set-new-number", async (req, res) => {
  const { newDigits } = req.body;
  if (!newDigits) return res.status(400).json({ error: "number is required" });
 
  console.log('Setting new number....');
  _numberToRead=newDigits;
  res.json({ success: true, data:_numberToRead });
});

// Add forgery
app.post("/admin/add-forgery-item", upload.array("images", 10), async (req, res) => {  
console.log('adding new item...');

  const { names, msisdn, rejectReason, type } = req.body;
  if (!names || !msisdn || !type) return res.status(400).json({ error: "Invalid input" });

  /*
  if(msisdn.length<10 || msisdn.includes('*')){
    return res.status(400).json({data:msisdn, error: "Invalid msisdn" });
  } */

console.log('checking for existense of this msisdn');
const caseA = await caseCollection.find({type:"swap"}).toArray();
let continueState=true;
let caseN=null;

for(const caseZ of caseA){
  const msisdns=caseZ.msisdn.split(',');
  for(const numberN of msisdns){
    if(numberN==msisdn){
      continueState=false;
      caseN=caseZ;
      break;
    }
  }
}

if(continueState==false){
  console.log('Case found,updating instead...');

  const updated = { ...caseN };
  const changed = [];

  // Update name
  if (names) {
    console.log('updating names...');
    updated.name += `= ${names}`;
    changed.push("Names");
  }

  // Update rejectReason
  if (rejectReason) {
    console.log('updating rejecct reason...');
    const existingReasons = caseN.rejectReason ? caseN.rejectReason.split(",") : [];
    if (!existingReasons.includes(rejectReason)) {
      updated.rejectReason = caseN.rejectReason ? caseN.rejectReason + `,${rejectReason.trim()}` : rejectReason;
      changed.push("rejectReason");
    }
  }

  // Update msisdn
  if (msisdn) {
    console.log('updating msisdn...');
    const existingNumbers = caseN.msisdn.split(",");
    if (!existingNumbers.includes(msisdn)) {
      updated.msisdn += `,${msisdn},`;
      changed.push("MSISDN");
    }
  }

  // Update images
  const savedImages = (req.files || []).map(f => `/uploads/${f.filename}`);
  if (savedImages.length > 0) {
    console.log('>>>>>saving images...');
    updated.images.push(...savedImages);
    changed.push("Image");
  }

  // Log attempt
  updated.attempts.push({
    attemptNo: (updated.attempts.length + 1).toString(),
    timeStamp: new Date(),
    changedProperty: changed,
    constantProperties: [],
    newImages: savedImages
  });

  await caseCollection.updateOne({ id:caseN.id }, { $set: updated });
  await updateDynamicData({ lastForgeryAttempt: new Date() });

  res.json({ status: 200, updatedForgery: updated });
  return;
}


console.log('.....continuing case addition....');

  const savedImages = (req.files || []).map(f => `/uploads/${f.filename}`);
const Names=names.split('|');

  const newForgery = {
    type,
    id:Date.now().toString(),
    name: names,
    firstName:Names[0],
    middleName:Names[1],
    lastName:Names[2],
    msisdn:msisdn+',',
    images: savedImages,
    attempts: [{
      attemptNo: "1",
      timeStamp: new Date(),
      changedProperty: ["Image"],
      constantProperties: ["MSISDN", "Name"],
      newImages: savedImages
    }],
    timeStamp: new Date(),
    rejectReason: rejectReason || "unknown"
  };

  const result = await caseCollection.insertOne(newForgery);
  await updateDynamicData({ lastForgeryAttempt: new Date() });

  res.json({ _id: result.insertedId, ...newForgery });
});

// Delete forgery
app.post("/admin/delete-forgery", async (req, res) => {
  const { id } = req.body;
  if (!id) return res.status(400).json({ error: "Missing case ID" });

  const caseN = await caseCollection.findOne({ id });
  if (!caseN) return res.status(404).json({ error: "Case not found" });

  // Remove images
  caseN.images.forEach(imgPath => {
    const fullPath = path.join(process.cwd(), imgPath.replace("/uploads/", "uploads/"));
    if (fs.existsSync(fullPath)) fs.unlinkSync(fullPath);
  });

  await caseCollection.deleteOne({ id });
  res.json({ success: true, id });
});

// Update forgery:
app.post("/admin/update-case-property", upload.array("images", 10), async (req, res) => {
  
  const { id, names, msisdn, rejectReason } = req.body;
  console.log('updating case',id);
  if (!id) return res.status(400).json({ error: "Missing forgery ID" });

  const caseN = await caseCollection.findOne({ id });
  if (!caseN) return res.status(404).json({ error: "Forgery not found" });

  const updated = { ...caseN };
  const changed = [];

  // Update name
  if (names) {
    console.log('updating names...');
    updated.name += `= ${names}`;
    changed.push("Names");
  }

  // Update rejectReason
  if (rejectReason) {
    console.log('updating rejecct reason...');
    const existingReasons = caseN.rejectReason ? caseN.rejectReason.split(",") : [];
    if (!existingReasons.includes(rejectReason)) {
      updated.rejectReason = caseN.rejectReason ? caseN.rejectReason + `,${rejectReason.trim()}` : rejectReason;
      changed.push("rejectReason");
    }
  }

  // Update msisdn
  if (msisdn) {
    console.log('updating msisdn...');
    const existingNumbers = caseN.msisdn.split(",");
    if (!existingNumbers.includes(msisdn)) {
      updated.msisdn += `,${msisdn},`;
      changed.push("MSISDN");
    }
  }

  // Update images
  const savedImages = (req.files || []).map(f => `/uploads/${f.filename}`);
  if (savedImages.length > 0) {
    console.log('>>>>>saving images...');
    updated.images.push(...savedImages);
    changed.push("Image");
  }

  // Log attempt
  updated.attempts.push({
    attemptNo: (updated.attempts.length + 1).toString(),
    timeStamp: new Date(),
    changedProperty: changed,
    constantProperties: [],
    newImages: savedImages
  });

  await caseCollection.updateOne({ id }, { $set: updated });
  await updateDynamicData({ lastForgeryAttempt: new Date() });

  res.json({ status: 200, updatedForgery: updated });
});

// Serve static files
app.use("/uploads", express.static(UPLOAD_DIR));
const buildPath = path.join(process.cwd(), "lintServer/build");
if (fs.existsSync(buildPath)) app.use(express.static(buildPath));

app.get("/", (req, res) => {
  res.sendFile(path.join(buildPath, "index.html"));
});

// Detect local IP
function getLocalIP() {
  const ips = [];
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name]) {
      if (net.family === "IPv4" && !net.internal) ips.push(net.address);
    }
  }
  return ips.length ? ips : ["127.0.0.1"];
}

// Root redirect (hand-shake)
app.get("/hand-shake", (req, res) => {
  const ip = getLocalIP();
  const serverUrl = `http://${ip[1] || ip[0]}:${PORT}`;
  const html = `
    <html>
      <head>
        <script>
          localStorage.setItem('forgery-server', "${serverUrl}");
          window.location.href = "${serverUrl}/";
        </script>
      </head>
      <body>
        <label>Redirecting...</label>
      </body>
    </html>
  `;
  res.send(html);
});

// ================= START SERVER =================
connectMongo()
  .then(() => {
    app.listen(PORT, "0.0.0.0", () => {
      const ip = getLocalIP();
      console.log(`-------------------Forgery Server is running------------------------`);
      console.log(`  Local:   http://localhost:${PORT}`);
      console.log(`  Network: http://${ip[0]}:${PORT}`);
      console.log(`  Network: http://${ip[1] || ip[0]}:${PORT}`);
    });
  })
  .catch(err => console.error("MongoDB connection failed:", err));
