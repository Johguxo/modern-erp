// Plantilla del PDF del SOF (E5-H1, @react-pdf/renderer, fuente Helvetica integrada). Todo se arma con
// funciones que devuelven elementos de react-pdf (sin componentes propios): así el árbol se puede
// recorrer en las pruebas para leer el texto. Textos de es-PE, fechas en la zona del tenant y dinero
// con los helpers de src/ui/format (nunca `number` para calcular).
import {
  Document,
  Image,
  Page,
  StyleSheet,
  Text,
  View,
  type DocumentProps,
} from '@react-pdf/renderer';
import type { ReactElement } from 'react';

import type { PdfBrand, SofPdfModel } from '@/modules/documents';
import { formatDateTime } from '@/ui/format/date';
import { formatMoney, trimDecimal } from '@/ui/format/money';
import { messages } from '@/ui/messages/es-PE';

const t = messages.pdf;

const INK = '#0F172A';
const MUTED = '#475569';
const BORDER = '#CBD5E1';
const DIVIDER = '#EEF2F6';
const DEFAULT_PRIMARY = '#0B5CD5';
const HEX = /^#[0-9A-Fa-f]{6}$/;

const styles = StyleSheet.create({
  page: {
    fontFamily: 'Helvetica',
    fontSize: 9,
    color: INK,
    paddingTop: 36,
    paddingHorizontal: 36,
    paddingBottom: 54,
  },
  header: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 18 },
  brand: { flexDirection: 'row', alignItems: 'center', maxWidth: '55%' },
  logo: { height: 36, maxWidth: 110, objectFit: 'contain', marginRight: 10 },
  brandName: { fontSize: 14, fontFamily: 'Helvetica-Bold' },
  titleBox: { alignItems: 'flex-end' },
  title: { fontSize: 11, color: MUTED },
  number: { fontSize: 18, fontFamily: 'Helvetica-Bold', marginTop: 2 },
  meta: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: BORDER,
    paddingVertical: 8,
    marginBottom: 16,
  },
  metaItem: { width: '33.33%', paddingRight: 8, marginBottom: 6 },
  metaItemWide: { width: '100%', paddingRight: 8 },
  label: { fontSize: 7.5, color: MUTED, textTransform: 'uppercase', marginBottom: 2 },
  sectionTitle: { fontSize: 10, fontFamily: 'Helvetica-Bold', marginBottom: 6, marginTop: 4 },
  tableHead: { flexDirection: 'row', paddingVertical: 4, paddingHorizontal: 4 },
  headCell: { fontSize: 8, fontFamily: 'Helvetica-Bold', color: '#FFFFFF' },
  row: {
    flexDirection: 'row',
    paddingVertical: 4,
    paddingHorizontal: 4,
    borderBottomWidth: 1,
    borderColor: DIVIDER,
  },
  small: { fontSize: 7.5, color: MUTED, marginTop: 1 },
  totalRow: { flexDirection: 'row', justifyContent: 'flex-end', marginTop: 8, marginBottom: 16 },
  totalLabel: { fontSize: 10, color: MUTED, marginRight: 12 },
  totalValue: { fontSize: 12, fontFamily: 'Helvetica-Bold' },
  note: {
    borderWidth: 1,
    borderColor: '#FDBA74',
    backgroundColor: '#FFF7ED',
    padding: 8,
    marginBottom: 16,
  },
  noteTitle: { fontSize: 9, fontFamily: 'Helvetica-Bold', color: '#7C2D12', marginBottom: 4 },
  noteText: { fontSize: 8.5, color: '#7C2D12', marginBottom: 2 },
  signatures: { flexDirection: 'row', flexWrap: 'wrap' },
  signature: {
    width: '33.33%',
    paddingRight: 10,
    marginBottom: 10,
  },
  signatureLine: { borderTopWidth: 1, borderColor: INK, paddingTop: 4, marginTop: 22 },
  signatureLinePending: { borderTopWidth: 1, borderColor: BORDER, paddingTop: 4, marginTop: 22 },
  stepName: { fontFamily: 'Helvetica-Bold' },
  pendingText: { color: MUTED },
  watermark: {
    position: 'absolute',
    top: 330,
    left: 50,
    fontSize: 96,
    fontFamily: 'Helvetica-Bold',
    color: '#E2E8F0',
    transform: 'rotate(-35deg)',
  },
  footer: {
    position: 'absolute',
    bottom: 24,
    left: 36,
    right: 36,
    flexDirection: 'row',
    justifyContent: 'space-between',
    fontSize: 7.5,
    color: MUTED,
  },
});

// Anchos de las columnas de ítems (suman 100 %).
const COLUMNS = {
  lineNo: '6%',
  code: '14%',
  description: '34%',
  unit: '8%',
  quantity: '12%',
  unitPrice: '13%',
  subtotal: '13%',
} as const;

export interface SofDocumentProps {
  readonly model: SofPdfModel;
  readonly brand: PdfBrand;
  /** Zona del tenant, para las fechas. */
  readonly timezone: string;
  readonly generatedAt: Date;
}

const primaryOf = (brand: PdfBrand): string =>
  brand.primaryColor && HEX.test(brand.primaryColor) ? brand.primaryColor : DEFAULT_PRIMARY;

function metaItem(label: string, value: string, wide = false): ReactElement {
  return (
    <View key={label} style={wide ? styles.metaItemWide : styles.metaItem}>
      <Text style={styles.label}>{label}</Text>
      <Text>{value}</Text>
    </View>
  );
}

/** El logo, solo si es PNG o JPG (el adaptador de marca descarta lo demás). */
function logoImage(brand: PdfBrand): ReactElement | null {
  if (!brand.logo) return null;
  return (
    // eslint-disable-next-line jsx-a11y/alt-text -- el Image de react-pdf no es un <img> y no admite alt
    <Image
      style={styles.logo}
      src={{ data: Buffer.from(brand.logo.bytes), format: brand.logo.format }}
    />
  );
}

function header({ model, brand }: SofDocumentProps): ReactElement {
  return (
    <View style={styles.header}>
      <View style={styles.brand}>
        {logoImage(brand)}
        <Text style={[styles.brandName, { color: primaryOf(brand) }]}>{brand.name}</Text>
      </View>
      <View style={styles.titleBox}>
        <Text style={styles.title}>{t.title}</Text>
        <Text style={styles.number}>{model.number ?? t.draftNumber}</Text>
      </View>
    </View>
  );
}

function metaBlock({ model, timezone }: SofDocumentProps): ReactElement {
  const date = (iso: string | null) => (iso ? formatDateTime(iso, timezone) : t.none);
  return (
    <View style={styles.meta}>
      {metaItem(t.createdAt, date(model.createdAt))}
      {metaItem(t.submittedAt, date(model.submittedAt))}
      {metaItem(t.approvedAt, date(model.approvedAt))}
      {metaItem(t.requester, model.requesterName ?? t.none)}
      {metaItem(t.costCenter, model.costCenterLabel ?? t.none)}
      {metaItem(t.equipment, model.equipmentLabel ?? t.none)}
      {metaItem(t.reason, model.reason ?? t.none, true)}
    </View>
  );
}

function itemsTable(props: SofDocumentProps): ReactElement {
  const { model } = props;
  const { currency } = model;
  const cols = t.columns;
  const right = { textAlign: 'right' } as const;
  return (
    <View>
      <Text style={styles.sectionTitle}>{t.items}</Text>
      <View style={[styles.tableHead, { backgroundColor: primaryOf(props.brand) }]} fixed>
        <Text style={[styles.headCell, { width: COLUMNS.lineNo }]}>{cols.lineNo}</Text>
        <Text style={[styles.headCell, { width: COLUMNS.code }]}>{cols.code}</Text>
        <Text style={[styles.headCell, { width: COLUMNS.description }]}>{cols.description}</Text>
        <Text style={[styles.headCell, { width: COLUMNS.unit }]}>{cols.unit}</Text>
        <Text style={[styles.headCell, { width: COLUMNS.quantity }, right]}>{cols.quantity}</Text>
        <Text style={[styles.headCell, { width: COLUMNS.unitPrice }, right]}>{cols.unitPrice}</Text>
        <Text style={[styles.headCell, { width: COLUMNS.subtotal }, right]}>{cols.subtotal}</Text>
      </View>
      {model.lines.map((line) => (
        <View key={line.lineNo} style={styles.row} wrap={false}>
          <Text style={{ width: COLUMNS.lineNo }}>{String(line.lineNo)}</Text>
          <Text style={{ width: COLUMNS.code }}>{line.productCode}</Text>
          <View style={{ width: COLUMNS.description, paddingRight: 6 }}>
            <Text>
              {line.description}
              {line.revisionLabel ? `  (${t.revision(line.revisionLabel)})` : ''}
            </Text>
            {line.equipmentLabel ? <Text style={styles.small}>{line.equipmentLabel}</Text> : null}
            {line.notes ? <Text style={styles.small}>{line.notes}</Text> : null}
          </View>
          <Text style={{ width: COLUMNS.unit }}>{line.unit}</Text>
          <Text style={[{ width: COLUMNS.quantity }, right]}>{trimDecimal(line.quantity, 0)}</Text>
          <Text style={[{ width: COLUMNS.unitPrice }, right]}>
            {formatMoney(line.unitPrice, currency, { maxFractionDigits: 4 })}
          </Text>
          <Text style={[{ width: COLUMNS.subtotal }, right]}>
            {formatMoney(line.subtotal, currency)}
          </Text>
        </View>
      ))}
      <View style={styles.totalRow} wrap={false}>
        <Text style={styles.totalLabel}>{t.total}</Text>
        <Text style={styles.totalValue}>{formatMoney(model.totalAmount, currency)}</Text>
      </View>
    </View>
  );
}

function correctionsNote({ model, timezone }: SofDocumentProps): ReactElement | null {
  if (model.corrections.length === 0) return null;
  return (
    <View style={styles.note} wrap={false}>
      <Text style={styles.noteTitle}>{t.corrections}</Text>
      {model.corrections.map((correction, index) => {
        const kind = correction.changeType ? ` ${t.correctionKinds[correction.changeType]}` : '';
        const who = t.correctionBy(
          correction.actorName,
          correction.at ? formatDateTime(correction.at, timezone) : t.none,
        );
        return (
          <Text key={index} style={styles.noteText}>
            {`${t.correctionLine(correction.lineNo)}${kind}: ${correction.reason} (${who})`}
          </Text>
        );
      })}
    </View>
  );
}

function signaturesBlock({ model, timezone }: SofDocumentProps): ReactElement | null {
  if (model.signatures.length === 0) return null;
  return (
    <View wrap={false}>
      <Text style={styles.sectionTitle}>{t.signatures}</Text>
      <View style={styles.signatures}>
        {model.signatures.map((signature, index) => (
          <View key={index} style={styles.signature}>
            <View
              style={
                signature.state === 'signed' ? styles.signatureLine : styles.signatureLinePending
              }
            >
              <Text style={styles.stepName}>{signature.stepName}</Text>
              {signature.state === 'signed' ? (
                <View>
                  <Text>{t.signedBy(signature.actorName)}</Text>
                  {signature.at ? (
                    <Text style={styles.small}>{formatDateTime(signature.at, timezone)}</Text>
                  ) : null}
                  {signature.partial ? <Text style={styles.small}>{t.partial}</Text> : null}
                </View>
              ) : (
                <Text style={styles.pendingText}>{t.pending}</Text>
              )}
            </View>
          </View>
        ))}
      </View>
    </View>
  );
}

function footer({ generatedAt, timezone }: SofDocumentProps): ReactElement {
  return (
    <View style={styles.footer} fixed>
      <Text>{t.footer(formatDateTime(generatedAt, timezone))}</Text>
      <Text render={({ pageNumber, totalPages }) => t.page(pageNumber, totalPages)} />
    </View>
  );
}

/** El documento completo. Es una función (no un componente): se llama con las props. */
export function sofDocument(props: SofDocumentProps): ReactElement<DocumentProps> {
  const { model, brand } = props;
  return (
    <Document title={`${t.title} ${model.number ?? t.draftNumber}`} author={brand.name}>
      <Page size="A4" style={styles.page}>
        {model.watermark ? (
          <Text style={styles.watermark} fixed>
            {t.watermark[model.watermark]}
          </Text>
        ) : null}
        {header(props)}
        {metaBlock(props)}
        {itemsTable(props)}
        {correctionsNote(props)}
        {signaturesBlock(props)}
        {footer(props)}
      </Page>
    </Document>
  );
}
