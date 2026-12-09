import { Document, Page, Text, View, StyleSheet, renderToBuffer } from "@react-pdf/renderer";
import { formatMoney } from "@/lib/finance/currency";
import { DOC, formatDocumentDate } from "@/lib/finance/document-theme";

/**
 * Platform billing documents — schools paying SchoolAid.
 *
 * These are NOT the school fee invoice/receipt in `src/lib/finance/*`. They share
 * the design tokens so paper looks like the rest of the product, but they read
 * only `platform_*` records and use platform billing currency.
 */

export type PlatformBillingIdentity = {
  product_name: string;
  account_name: string | null;
  bank_name: string | null;
  account_number: string | null;
  phone: string | null;
  whatsapp: string | null;
  website: string | null;
  footer: string | null;
};

export type PlatformInvoicePdfData = {
  identity: PlatformBillingIdentity;
  school: { name: string; address: string | null; phone: string | null; email: string | null };
  invoice: {
    number: string;
    status: string;
    kind: string;
    period_label: string;
    issued_at: string | null;
    due_at: string | null;
    currency: string;
    student_count: number;
    notes: string | null;
    payment_status: string;
  };
  lines: Array<{
    label: string;
    quantity: number;
    unit_amount: number;
    amount: number;
    type: "feature" | "adjustment";
  }>;
  subtotal: number;
  adjustments_total: number;
  total: number;
  amount_paid: number;
  balance: number;
};

export type PlatformReceiptPdfData = {
  identity: PlatformBillingIdentity;
  school: { name: string; address: string | null; phone: string | null; email: string | null };
  receipt: {
    number: string;
    paid_at: string;
    method: string;
    reference: string | null;
    notes: string | null;
    currency: string;
  };
  invoice: {
    number: string;
    period_label: string;
    total: number;
    paid_to_date: number;
    balance_after: number;
  };
  amount: number;
};

const styles = StyleSheet.create({
  page: { padding: 32, fontSize: DOC.size.body, fontFamily: "Helvetica", color: DOC.color.text },
  brand: { fontSize: DOC.size.school, fontWeight: "bold", color: DOC.color.brand },
  docTitle: { fontSize: DOC.size.title, fontWeight: "bold", textAlign: "right", color: DOC.color.text },
  muted: { color: DOC.color.muted, fontSize: DOC.size.caption },
  section: { marginTop: DOC.space.lg },
  row: { flexDirection: "row", justifyContent: "space-between", marginTop: 3 },
  tableHead: {
    flexDirection: "row",
    borderBottomWidth: 1,
    borderBottomColor: DOC.color.container,
    paddingBottom: 4,
    marginTop: DOC.space.md,
  },
  tableRow: {
    flexDirection: "row",
    borderBottomWidth: 0.5,
    borderBottomColor: DOC.color.separator,
    paddingVertical: 4,
  },
  colItem: { flex: 3 },
  colQty: { flex: 0.7, textAlign: "right" },
  colRate: { flex: 1, textAlign: "right" },
  colAmount: { flex: 1.2, textAlign: "right" },
  bold: { fontWeight: "bold" },
  totalLabel: { fontSize: DOC.size.emphasis, fontWeight: "bold" },
  totalValue: { fontSize: DOC.size.emphasis, fontWeight: "bold", color: DOC.color.brand },
  badge: { fontSize: DOC.size.caption, color: DOC.color.muted },
  bank: {
    marginTop: DOC.space.lg,
    padding: DOC.space.md,
    backgroundColor: DOC.color.tint,
    borderWidth: 1,
    borderColor: DOC.color.separator,
    borderRadius: DOC.radius,
  },
  footer: { marginTop: DOC.space.xl, paddingTop: DOC.space.sm, borderTopWidth: 1, borderTopColor: DOC.color.container, fontSize: DOC.size.fine, color: DOC.color.faint },
});

function money(value: number, currency: string): string {
  return formatMoney(value, currency);
}

export async function renderPlatformInvoicePdf(data: PlatformInvoicePdfData): Promise<Buffer> {
  const c = data.invoice.currency;

  const doc = (
    <Document>
      <Page size="A4" style={styles.page}>
        <View style={styles.row}>
          <View>
            <Text style={styles.brand}>{data.identity.product_name}</Text>
            <Text style={styles.muted}>Platform billing</Text>
          </View>
          <View>
            <Text style={styles.docTitle}>
              {data.invoice.kind === "credit_note"
                ? "CREDIT NOTE"
                : data.invoice.kind === "adjustment"
                  ? "ADJUSTMENT INVOICE"
                  : "PLATFORM INVOICE"}
            </Text>
            <Text style={[styles.muted, { textAlign: "right" }]}>{data.invoice.number}</Text>
          </View>
        </View>

        <View style={styles.section}>
          <Text style={styles.bold}>Billed to</Text>
          <Text style={{ marginTop: 2 }}>{data.school.name}</Text>
          {data.school.address ? <Text style={styles.muted}>{data.school.address}</Text> : null}
          {[data.school.phone, data.school.email].filter(Boolean).length > 0 ? (
            <Text style={styles.muted}>{[data.school.phone, data.school.email].filter(Boolean).join(" · ")}</Text>
          ) : null}
        </View>

        <View style={styles.section}>
          <View style={styles.row}>
            <Text style={styles.muted}>Billing period</Text>
            <Text>{data.invoice.period_label}</Text>
          </View>
          <View style={styles.row}>
            <Text style={styles.muted}>Active students</Text>
            <Text>{data.invoice.student_count}</Text>
          </View>
          <View style={styles.row}>
            <Text style={styles.muted}>Issued</Text>
            <Text>{data.invoice.issued_at ? formatDocumentDate(data.invoice.issued_at) : "—"}</Text>
          </View>
          <View style={styles.row}>
            <Text style={styles.muted}>Due</Text>
            <Text>{data.invoice.due_at ? formatDocumentDate(data.invoice.due_at) : "—"}</Text>
          </View>
          <View style={styles.row}>
            <Text style={styles.muted}>Status</Text>
            <Text style={styles.badge}>{data.invoice.status.toUpperCase()} · {data.invoice.payment_status.replace("_", " ").toUpperCase()}</Text>
          </View>
        </View>

        <View style={styles.tableHead}>
          <Text style={[styles.colItem, styles.bold]}>Item</Text>
          <Text style={[styles.colQty, styles.bold]}>Qty</Text>
          <Text style={[styles.colRate, styles.bold]}>Rate</Text>
          <Text style={[styles.colAmount, styles.bold]}>Amount</Text>
        </View>
        {data.lines.map((line, index) => (
          <View key={`${line.label}-${index}`} style={styles.tableRow}>
            <Text style={styles.colItem}>{line.label}</Text>
            <Text style={styles.colQty}>{line.quantity}</Text>
            <Text style={styles.colRate}>{money(line.unit_amount, c)}</Text>
            <Text style={styles.colAmount}>{money(line.amount, c)}</Text>
          </View>
        ))}

        <View style={[styles.section, { alignItems: "flex-end" }]}>
          <View style={{ width: "55%" }}>
            <View style={styles.row}>
              <Text style={styles.muted}>Subtotal</Text>
              <Text>{money(data.subtotal, c)}</Text>
            </View>
            <View style={styles.row}>
              <Text style={styles.muted}>Adjustments</Text>
              <Text>{money(data.adjustments_total, c)}</Text>
            </View>
            <View style={[styles.row, { marginTop: 6 }]}>
              <Text style={styles.totalLabel}>Total</Text>
              <Text style={styles.totalValue}>{money(data.total, c)}</Text>
            </View>
            <View style={styles.row}>
              <Text style={styles.muted}>Paid</Text>
              <Text>{money(data.amount_paid, c)}</Text>
            </View>
            <View style={styles.row}>
              <Text style={styles.totalLabel}>Balance</Text>
              <Text style={styles.totalValue}>{money(data.balance, c)}</Text>
            </View>
          </View>
        </View>

        {data.invoice.notes ? (
          <View style={styles.section}>
            <Text style={styles.muted}>Notes</Text>
            <Text style={{ marginTop: 2 }}>{data.invoice.notes}</Text>
          </View>
        ) : null}

        <View style={styles.bank}>
          <Text style={styles.bold}>Payment details</Text>
          {data.identity.account_name ? <Text style={styles.muted}>Account name: {data.identity.account_name}</Text> : null}
          {data.identity.bank_name ? <Text style={styles.muted}>Bank: {data.identity.bank_name}</Text> : null}
          {data.identity.account_number ? <Text style={styles.muted}>Account number: {data.identity.account_number}</Text> : null}
          {data.identity.whatsapp ? <Text style={styles.muted}>WhatsApp: {data.identity.whatsapp}</Text> : null}
        </View>

        <Text style={styles.footer}>
          {data.identity.footer ||
            `Issued by ${data.identity.product_name}. This invoice covers platform access and enabled modules. Payments are confirmed by their own receipts.`}
        </Text>
      </Page>
    </Document>
  );

  return renderToBuffer(doc);
}

export async function renderPlatformReceiptPdf(data: PlatformReceiptPdfData): Promise<Buffer> {
  const c = data.receipt.currency;

  const doc = (
    <Document>
      <Page size="A4" style={styles.page}>
        <View style={styles.row}>
          <View>
            <Text style={styles.brand}>{data.identity.product_name}</Text>
            <Text style={styles.muted}>Platform billing</Text>
          </View>
          <View>
            <Text style={styles.docTitle}>PAYMENT RECEIPT</Text>
            <Text style={[styles.muted, { textAlign: "right" }]}>{data.receipt.number}</Text>
          </View>
        </View>

        <View style={styles.section}>
          <Text style={styles.bold}>Received from</Text>
          <Text style={{ marginTop: 2 }}>{data.school.name}</Text>
          {[data.school.phone, data.school.email].filter(Boolean).length > 0 ? (
            <Text style={styles.muted}>{[data.school.phone, data.school.email].filter(Boolean).join(" · ")}</Text>
          ) : null}
        </View>

        <View style={styles.section}>
          <View style={styles.row}>
            <Text style={styles.muted}>Invoice</Text>
            <Text>{data.invoice.number}</Text>
          </View>
          <View style={styles.row}>
            <Text style={styles.muted}>Billing period</Text>
            <Text>{data.invoice.period_label}</Text>
          </View>
          <View style={styles.row}>
            <Text style={styles.muted}>Date paid</Text>
            <Text>{formatDocumentDate(data.receipt.paid_at)}</Text>
          </View>
          <View style={styles.row}>
            <Text style={styles.muted}>Method</Text>
            <Text>{data.receipt.method}</Text>
          </View>
          {data.receipt.reference ? (
            <View style={styles.row}>
              <Text style={styles.muted}>Reference</Text>
              <Text>{data.receipt.reference}</Text>
            </View>
          ) : null}
        </View>

        <View style={[styles.section, { alignItems: "flex-end" }]}>
          <View style={{ width: "55%" }}>
            <View style={styles.row}>
              <Text style={styles.totalLabel}>Amount received</Text>
              <Text style={styles.totalValue}>{money(data.amount, c)}</Text>
            </View>
            <View style={styles.row}>
              <Text style={styles.muted}>Invoice total</Text>
              <Text>{money(data.invoice.total, c)}</Text>
            </View>
            <View style={styles.row}>
              <Text style={styles.muted}>Paid to date</Text>
              <Text>{money(data.invoice.paid_to_date, c)}</Text>
            </View>
            <View style={styles.row}>
              <Text style={styles.totalLabel}>Balance after</Text>
              <Text style={styles.totalValue}>{money(data.invoice.balance_after, c)}</Text>
            </View>
          </View>
        </View>

        {data.receipt.notes ? (
          <View style={styles.section}>
            <Text style={styles.muted}>Notes</Text>
            <Text style={{ marginTop: 2 }}>{data.receipt.notes}</Text>
          </View>
        ) : null}

        <Text style={styles.footer}>
          {data.identity.footer || `Thank you. This receipt confirms a payment received by ${data.identity.product_name}.`}
        </Text>
      </Page>
    </Document>
  );

  return renderToBuffer(doc);
}
