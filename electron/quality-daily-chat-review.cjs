function normalizeQualityDailyChatReview(input, today) {
  const source = input && typeof input === "object" && !Array.isArray(input) ? input : {};
  const customerPhone = String(source.customerPhone || "").trim().slice(0, 80);
  const whatsappUsername = String(source.whatsappUsername || "").trim().slice(0, 120);
  const chatId = String(source.chatId || "").trim().slice(0, 160);
  const conversationStartDate = String(source.conversationStartDate || "").trim();
  const campaign = String(source.campaign || "").trim().slice(0, 160);
  const normalizedWhatsappUsername = whatsappUsername.replace(/^@/, "").trim();

  if (!customerPhone && !whatsappUsername && !chatId) {
    return { ok: false, message: "Enter a customer phone number, WhatsApp username, or chat ID." };
  }
  if (customerPhone && !customerPhone.replace(/\D/g, "")) {
    return { ok: false, message: "Enter a valid customer phone number." };
  }
  if (whatsappUsername && !normalizedWhatsappUsername) {
    return { ok: false, message: "Enter a valid WhatsApp username." };
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(conversationStartDate)
    || Number.isNaN(Date.parse(`${conversationStartDate}T00:00:00Z`))
    || new Date(`${conversationStartDate}T00:00:00Z`).toISOString().slice(0, 10) !== conversationStartDate) {
    return { ok: false, message: "Enter a valid conversation start date." };
  }
  if (conversationStartDate > today) {
    return { ok: false, message: "Conversation start date cannot be in the future." };
  }
  if (!campaign) return { ok: false, message: "Choose a campaign for this conversation." };

  const referenceKeys = [
    ...(customerPhone ? [`phone:${customerPhone.replace(/\D/g, "")}`] : []),
    ...(normalizedWhatsappUsername ? [`whatsapp:${normalizedWhatsappUsername.toLowerCase()}`] : []),
    ...(chatId ? [`chat:${chatId.toLowerCase()}`] : []),
  ];

  return {
    ok: true,
    value: {
      customerPhone,
      whatsappUsername,
      chatId,
      conversationStartDate,
      campaign,
      referenceKeys,
    },
  };
}

module.exports = { normalizeQualityDailyChatReview };
