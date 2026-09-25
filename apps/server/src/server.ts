import "dotenv/config";
import app from "./app";

const PORT = Number(process.env.PORT) || 3002;

app.listen(PORT, () => {
  console.log(`Stock Data server running on http://localhost:${PORT}`);
});
