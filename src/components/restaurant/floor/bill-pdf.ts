// The restaurant's bill as a PDF, drawn from its saved bill format.

import { formatMoney } from "../../../lib/restaurant-ops";

export interface BillPdfProfile {
  businessName: string;
  address: string;
  contact: string;
  taxId: string;
  terms: string;
  logo: string;
  signature: string;
  stamp: string;
}

export interface BillPdfOrder {
  orderNo: number;
  tableName: string;
  guestName: string;
  createdAt?: string | null;
  lines: { name: string; quantity: number; lineTotalMinor: number }[];
  subtotalMinor: number;
  serviceMinor: number;
  taxMinor: number;
  taxLines?: { name: string; minor: number }[];
  discountMinor: number;
  totalMinor: number;
  paidMinor: number;
  paymentClaimRef?: string;
}

async function drawBill(
  profile: BillPdfProfile,
  order: BillPdfOrder,
  currency: string,
) {
  const { jsPDF } = await import("jspdf");
  const doc = new jsPDF({ unit: "mm", format: "a5" });
  const width = doc.internal.pageSize.getWidth();
  const height = doc.internal.pageSize.getHeight();
  const left = 12;
  const right = width - 12;
  // The built-in PDF fonts have no rupee sign.
  const money = (minor: number) => formatMoney(minor, currency).replace("₹", "Rs. ");

  const image = (data: string, x: number, y: number, maxW: number, maxH: number) => {
    if (!data.startsWith("data:image/")) return false;
    try {
      const info = doc.getImageProperties(data);
      const scale = Math.min(maxW / info.width, maxH / info.height);
      doc.addImage(data, info.fileType, x, y, info.width * scale, info.height * scale);
      return true;
    } catch {
      return false;
    }
  };

  doc.setFillColor(0, 89, 198);
  doc.rect(0, 0, width, 3, "F");
  let y = 12;
  const textLeft = image(profile.logo, left, 9, 22, 18) ? left + 26 : left;
  doc.setFont("helvetica", "bold").setFontSize(15).setTextColor(20);
  doc.text(profile.businessName || "Restaurant", textLeft, y + 2);
  doc.setFont("helvetica", "normal").setFontSize(8).setTextColor(110);
  y += 7;
  for (const text of [
    profile.address,
    profile.contact,
    profile.taxId && `Tax ID: ${profile.taxId}`,
  ]) {
    if (!text) continue;
    const wrapped = doc.splitTextToSize(text, right - textLeft) as string[];
    doc.text(wrapped, textLeft, y);
    y += wrapped.length * 3.6;
  }
  y = Math.max(y, 30) + 2;
  doc.setDrawColor(225).line(left, y, right, y);
  y += 6;

  const when = order.createdAt ? new Date(order.createdAt) : new Date();
  doc.setFont("helvetica", "bold").setFontSize(10).setTextColor(20);
  doc.text(`Bill #${order.orderNo}`, left, y);
  doc.setFont("helvetica", "normal").setFontSize(8).setTextColor(110);
  doc.text(when.toLocaleString("en-IN"), right, y, { align: "right" });
  y += 4.5;
  doc.text([order.tableName, order.guestName].filter(Boolean).join("  |  "), left, y);
  y += 5;

  const tableHead = () => {
    doc.setFillColor(243, 246, 252).rect(left, y, right - left, 7, "F");
    doc.setFont("helvetica", "bold").setFontSize(8).setTextColor(60);
    doc.text("Item", left + 2, y + 4.8);
    doc.text("Qty", right - 30, y + 4.8, { align: "right" });
    doc.text("Amount", right - 2, y + 4.8, { align: "right" });
    y += 11;
    doc.setFont("helvetica", "normal").setTextColor(30);
  };
  const room = (needed: number) => {
    if (y + needed <= height - 10) return;
    doc.addPage();
    y = 12;
  };
  tableHead();
  for (const line of order.lines) {
    const name = doc.splitTextToSize(line.name, right - left - 46) as string[];
    room(name.length * 4 + 2);
    doc.text(name, left + 2, y);
    doc.text(String(line.quantity), right - 30, y, { align: "right" });
    doc.text(money(line.lineTotalMinor), right - 2, y, { align: "right" });
    y += name.length * 4 + 1.5;
  }
  room(40);
  doc.line(left, y, right, y);
  y += 5;
  const total = (label: string, minor: number, strong = false) => {
    doc.setFont("helvetica", strong ? "bold" : "normal").setFontSize(strong ? 11 : 8.5);
    doc.setTextColor(strong ? 20 : 90);
    doc.text(label, right - 45, y);
    doc.text(money(minor), right - 2, y, { align: "right" });
    y += strong ? 6 : 4.2;
  };
  total("Subtotal", order.subtotalMinor);
  if (order.serviceMinor) total("Service charge", order.serviceMinor);
  if (order.taxLines?.length) {
    for (const line of order.taxLines) if (line.minor) total(line.name, line.minor);
  } else if (order.taxMinor) total("Tax", order.taxMinor);
  if (order.discountMinor) total("Discount", -order.discountMinor);
  total("Total", order.totalMinor, true);
  if (order.paidMinor) total("Paid", order.paidMinor);
  const paid = order.paidMinor >= order.totalMinor && order.totalMinor > 0;
  doc.setFont("helvetica", "bold").setFontSize(12);
  if (paid) doc.setTextColor(5, 150, 105).text("PAID", left, y - 5);
  if (order.paymentClaimRef) {
    doc.setFont("helvetica", "normal").setFontSize(8).setTextColor(110);
    doc.text(`Payment ref: ${order.paymentClaimRef}`, left, y);
  }

  room(34);
  y += 4;
  image(profile.stamp, left, y, 28, 22);
  if (image(profile.signature, right - 36, y, 36, 16)) {
    doc.setFont("helvetica", "normal").setFontSize(8).setTextColor(110);
    doc.text("Authorised signatory", right, y + 20, { align: "right" });
  }
  y += 26;
  if (profile.terms) {
    const terms = doc.splitTextToSize(profile.terms, right - left) as string[];
    room(Math.min(terms.length, 20) * 3.3 + 8);
    doc.setFont("helvetica", "bold").setFontSize(8).setTextColor(60);
    doc.text("Terms and conditions", left, y);
    doc.setFont("helvetica", "normal").setFontSize(7.5).setTextColor(110);
    doc.text(terms, left, y + 4);
  }
  return doc;
}

export async function downloadBillPdf(
  profile: BillPdfProfile,
  order: BillPdfOrder,
  currency: string,
) {
  const doc = await drawBill(profile, order, currency);
  doc.save(`bill-${order.orderNo}.pdf`);
}

export async function billPdfBytes(
  profile: BillPdfProfile,
  order: BillPdfOrder,
  currency: string,
): Promise<Uint8Array> {
  const doc = await drawBill(profile, order, currency);
  return new Uint8Array(doc.output("arraybuffer"));
}
