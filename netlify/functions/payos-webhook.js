import { createClient } from "@supabase/supabase-js";
import { PayOS } from "@payos/node";

const text = (statusCode, body) => ({
  statusCode,
  headers: {
    "Content-Type": "text/plain",
    "Cache-Control": "no-store"
  },
  body
});

function requiredEnv(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing environment variable: ${name}`);
  return value;
}

export const handler = async (event) => {
  // Cho phép mở URL trên trình duyệt hoặc công cụ kiểm tra health-check.
  if (event.httpMethod === "GET" || event.httpMethod === "HEAD") {
    return text(200, "payOS webhook is running");
  }

  if (event.httpMethod === "OPTIONS") {
    return text(200, "OK");
  }

  if (event.httpMethod !== "POST") {
    return text(405, "Method not allowed");
  }

  try {
    const SUPABASE_URL = requiredEnv("SUPABASE_URL");
    const SUPABASE_SERVICE_ROLE_KEY = requiredEnv("SUPABASE_SERVICE_ROLE_KEY");
    const PAYOS_CLIENT_ID = requiredEnv("PAYOS_CLIENT_ID");
    const PAYOS_API_KEY = requiredEnv("PAYOS_API_KEY");
    const PAYOS_CHECKSUM_KEY = requiredEnv("PAYOS_CHECKSUM_KEY");

    const body = JSON.parse(event.body || "{}");

    // payOS confirm-webhook sẽ gửi dữ liệu mẫu kèm signature.
    // Nếu không có các field này thì coi như health check, không xử lý cộng lượt.
    if (!body || !body.data || !body.signature) {
      return text(200, "OK");
    }

    const payOS = new PayOS({
      clientId: PAYOS_CLIENT_ID,
      apiKey: PAYOS_API_KEY,
      checksumKey: PAYOS_CHECKSUM_KEY
    });

    const webhookData = payOS.webhooks.verify(body);
    const orderCode = String(webhookData?.orderCode || body?.data?.orderCode || "");
    if (!orderCode) return text(400, "Missing orderCode");

    const supabaseAdmin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
      auth: { persistSession: false }
    });

    const isPaid =
      body?.success === true ||
      body?.code === "00" ||
      webhookData?.code === "00" ||
      String(webhookData?.desc || "").toLowerCase().includes("success");

    if (isPaid) {
      const { error } = await supabaseAdmin.rpc("mark_payment_paid", {
        p_order_code: orderCode,
        p_raw_webhook: body
      });
      if (error) throw error;
    } else {
      const { error } = await supabaseAdmin.rpc("mark_payment_failed", {
        p_order_code: orderCode,
        p_status: body?.code || "failed",
        p_raw_webhook: body
      });
      if (error) throw error;
    }

    return text(200, "OK");
  } catch (err) {
    console.error("payos webhook error", err);
    return text(400, "Invalid webhook");
  }
};
