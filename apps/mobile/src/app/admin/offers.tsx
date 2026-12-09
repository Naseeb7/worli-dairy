import { useCallback, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { StyleSheet, TextInput, View, type TextInputProps } from 'react-native';

import { OFFER_ELIGIBILITY_AUDIENCES, OFFER_STATUSES, OFFER_TYPES, OFFER_VALUE_TYPES, type AdminOfferContract, type OfferEligibilityAudience, type OfferStatus, type OfferType, type OfferUsageReportContract, type OfferValueType } from '@worli-dairy/shared';
import { ActionButton } from '@/components/ui/action-button';
import { AppScreen } from '@/components/ui/app-screen';
import { StatePanel } from '@/components/ui/state-panel';
import { Text } from '@/components/ui/text';
import { Spacing } from '@/constants/theme';
import { isUnauthorizedError } from '@/features/auth/api';
import { useSession } from '@/features/auth/session-context';
import { createAdminOffer, getAdminBusinessSettings, getAdminOfferUsage, listAdminOffers, updateAdminOffer, type AdminOfferInput } from '@/features/admin/api';
import { formatRupees } from '@/features/consumer/format';
import { useTheme } from '@/hooks/use-theme';
import { BusinessDateTimeField, businessDateTimeParts } from '@/components/ui/business-date-time-field';
import { businessDateAt } from '@/features/business-date';
import { displayLabel } from '@/features/display-labels';

type OfferDraft = {
  name: string;
  description: string;
  type: OfferType;
  status: OfferStatus;
  valueType: OfferValueType;
  value: string;
  eligibilityAudience: OfferEligibilityAudience;
  startsAt: string;
  endsAt: string;
  perCustomerUsageLimit: string;
};

const NEW_DRAFT: OfferDraft = {
  name: '', description: '', type: 'order_discount', status: 'draft', valueType: 'fixed_paise',
  value: '', eligibilityAudience: 'all_customers', startsAt: '', endsAt: '', perCustomerUsageLimit: '1',
};

function draftFromOffer(offer: AdminOfferContract): OfferDraft {
  return {
    name: offer.name, description: offer.description ?? '', type: offer.type, status: offer.status,
    valueType: offer.valueType, value: String(offer.value), eligibilityAudience: offer.eligibilityAudience,
    startsAt: offer.startsAt, endsAt: offer.endsAt, perCustomerUsageLimit: String(offer.perCustomerUsageLimit),
  };
}

function isOffsetDateTime(value: string): boolean {
  return Number.isFinite(Date.parse(value)) && /(?:Z|[+-]\d{2}:\d{2})$/.test(value);
}

export default function AdminOffersScreen() {
  const theme = useTheme();
  const { accessToken, signOut } = useSession();
  const [offers, setOffers] = useState<AdminOfferContract[]>([]);
  const [businessTimezone, setBusinessTimezone] = useState('');
  const [usage, setUsage] = useState<Record<string, OfferUsageReportContract>>({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const [editingOffer, setEditingOffer] = useState<AdminOfferContract | null>(null);
  const [draft, setDraft] = useState<OfferDraft>(NEW_DRAFT);

  const load = useCallback(async () => {
    if (!accessToken) { setLoading(false); setError('An Admin session is required.'); return; }
    setLoading(true); setError('');
    try {
      const [nextOffers, settings] = await Promise.all([listAdminOffers(accessToken), getAdminBusinessSettings(accessToken)]);
      const usageReports = await Promise.all(nextOffers.map(async (offer) => [
        offer.id, await getAdminOfferUsage(accessToken, offer.id),
      ] as const));
      setOffers(nextOffers);
      setBusinessTimezone(settings.timezone);
      setUsage(Object.fromEntries(usageReports));
    } catch (cause) {
      if (isUnauthorizedError(cause)) signOut();
      setError(cause instanceof Error ? cause.message : 'Could not load offers and usage.');
    } finally { setLoading(false); }
  }, [accessToken, signOut]);

  useFocusEffect(useCallback(() => { void load(); }, [load]));

  function openNewForm() {
    if (!businessTimezone) { setError('Business timezone is unavailable. Reload offer settings before editing offers.'); return; }
    setEditingOffer(null); setDraft(NEW_DRAFT); setFormOpen(true); setError(''); setSuccess('');
  }
  function openEditForm(offer: AdminOfferContract) {
    if (!businessTimezone) { setError('Business timezone is unavailable. Reload offer settings before editing offers.'); return; }
    setEditingOffer(offer); setDraft(draftFromOffer(offer)); setFormOpen(true); setError(''); setSuccess('');
  }
  function change<K extends keyof OfferDraft>(key: K, value: OfferDraft[K]) { setDraft((current) => ({ ...current, [key]: value })); }

  async function saveOffer() {
    if (busy || !accessToken) return;
    const value = Number(draft.value);
    const limit = Number(draft.perCustomerUsageLimit);
    const start = Date.parse(draft.startsAt);
    const end = Date.parse(draft.endsAt);
    if (!draft.name.trim() || !Number.isSafeInteger(value) || value <= 0 || !Number.isSafeInteger(limit) || limit <= 0) {
      setError('Enter a name, a positive whole-number value, and a positive whole-number usage limit.'); return;
    }
    if (!isOffsetDateTime(draft.startsAt) || !isOffsetDateTime(draft.endsAt) || !Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
      setError('Enter valid ISO date-times with a timezone offset; the end must follow the start.'); return;
    }
    if (!businessTimezone) { setError('Business timezone is unavailable. Reload offer settings before saving.'); return; }
    const today = businessDateAt(new Date(), businessTimezone);
    const startBusinessDate = businessDateTimeParts(draft.startsAt, businessTimezone)?.date;
    const existingBusinessDate = editingOffer ? businessDateTimeParts(editingOffer.startsAt, businessTimezone)?.date : undefined;
    if (startBusinessDate && startBusinessDate < today && startBusinessDate !== existingBusinessDate) {
      setError(editingOffer
        ? 'The start date cannot be changed to another past business date.'
        : 'The offer start date cannot be before today in the business timezone.');
      return;
    }
    const input: AdminOfferInput = {
      name: draft.name.trim(),
      ...(draft.description.trim() ? { description: draft.description.trim() } : {}),
      type: draft.type, status: draft.status, valueType: draft.valueType, value,
      eligibilityAudience: draft.eligibilityAudience, startsAt: draft.startsAt, endsAt: draft.endsAt,
      perCustomerUsageLimit: limit,
    };
    setBusy(true); setError(''); setSuccess('');
    try {
      const saved = editingOffer
        ? await updateAdminOffer(accessToken, editingOffer.id, input)
        : await createAdminOffer(accessToken, input);
      await load();
      setFormOpen(false); setEditingOffer(null);
      setSuccess(`Offer “${saved.name}” ${editingOffer ? 'updated' : 'created'} successfully.`);
    } catch (cause) {
      if (isUnauthorizedError(cause)) signOut();
      setError(cause instanceof Error ? cause.message : 'Offer could not be saved.');
    } finally { setBusy(false); }
  }

  if (loading) return <AppScreen><StatePanel kind="loading" title="Loading offers" message="Getting offers and their usage reports." /></AppScreen>;
  return (
    <AppScreen>
      <Text style={{ color: theme.textSecondary }}>Offer eligibility and savings are confirmed when an order or recharge is processed.</Text>
      {error ? <StatePanel kind="error" title="Offer update needs attention" message={error} /> : null}
      {success ? <StatePanel kind="success" title="Offer saved" message={success} /> : null}
      <ActionButton title={formOpen ? 'Close offer form' : 'Create offer'} onPress={() => formOpen ? setFormOpen(false) : openNewForm()} disabled={busy || (!formOpen && !businessTimezone)} />
      {formOpen ? <View style={[styles.card, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
        <Text variant="heading">{editingOffer ? `Edit ${editingOffer.name}` : 'New offer'}</Text>
        <Field label="Name" value={draft.name} onChangeText={(v) => change('name', v)} theme={theme} />
        <Field label="Description (optional)" value={draft.description} onChangeText={(v) => change('description', v)} theme={theme} />
        <ChoiceGroup label="Offer type" values={OFFER_TYPES} selected={draft.type} labels={{ recharge_bonus: 'Recharge bonus', order_discount: 'Order discount' }} onSelect={(v) => change('type', v)} />
        <ChoiceGroup label="Status" values={OFFER_STATUSES} selected={draft.status} labels={{ draft: 'Draft', scheduled: 'Scheduled', active: 'Active', disabled: 'Disabled' }} onSelect={(v) => change('status', v)} />
        <ChoiceGroup label="Value type" values={OFFER_VALUE_TYPES} selected={draft.valueType} labels={{ fixed_paise: 'Fixed paise', percentage: 'Percentage' }} onSelect={(v) => change('valueType', v)} />
        <Field label={draft.valueType === 'fixed_paise' ? 'Value (paise)' : 'Value (percent)'} keyboardType="numeric" value={draft.value} onChangeText={(v) => change('value', v)} theme={theme} />
        <ChoiceGroup label="Eligibility" values={OFFER_ELIGIBILITY_AUDIENCES} selected={draft.eligibilityAudience} labels={{ all_customers: 'All customers', new_subscriber: 'New subscriber' }} onSelect={(v) => change('eligibilityAudience', v)} />
        <BusinessDateTimeField
          label={`Starts at (${businessTimezone || 'business timezone'})`}
          value={draft.startsAt}
          timeZone={businessTimezone}
          minimumDate={businessDateAt(new Date(), businessTimezone)}
          onChange={(v) => change('startsAt', v)}
        />
        <BusinessDateTimeField
          label={`Ends at (${businessTimezone || 'business timezone'})`}
          value={draft.endsAt}
          timeZone={businessTimezone}
          minimumDate={businessDateTimeParts(draft.startsAt, businessTimezone)?.date}
          onChange={(v) => change('endsAt', v)}
        />
        <Field label="Per-customer usage limit" keyboardType="numeric" value={draft.perCustomerUsageLimit} onChangeText={(v) => change('perCustomerUsageLimit', v)} theme={theme} />
        <ActionButton title={busy ? 'Saving…' : editingOffer ? 'Save offer changes' : 'Create offer'} disabled={busy} onPress={() => void saveOffer()} />
      </View> : null}

      {offers.length === 0 ? <StatePanel title="No offers" message="No offers have been created yet." /> : offers.map((offer) => {
        const report = usage[offer.id];
        return <View key={offer.id} style={[styles.card, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
          <Text variant="heading">{offer.name} · {displayLabel(offer.status)}</Text>
          {offer.description ? <Text>{offer.description}</Text> : null}
          <Text>Type: {displayLabel(offer.type)} · {offer.valueType === 'fixed_paise' ? `${offer.value} paise` : `${offer.value}%`}</Text>
          <Text>Eligibility: {displayLabel(offer.eligibilityAudience)} · Limit {offer.perCustomerUsageLimit} per customer</Text>
          <Text>Period: {new Date(offer.startsAt).toLocaleString()} – {new Date(offer.endsAt).toLocaleString()}</Text>
          <Text>Currently available: {offer.currentlyAvailable ? 'Yes' : 'No'}</Text>
          {report ? <Text>Usage: {report.redemptionCount} redemptions · Discounts {formatRupees(report.totalDiscountPaise)} · Recharge bonuses {formatRupees(report.totalRechargeBonusPaise)}</Text> : <Text style={{ color: theme.textSecondary }}>Usage report unavailable.</Text>}
          <ActionButton title="Edit offer" onPress={() => openEditForm(offer)} disabled={!businessTimezone} />
        </View>;
      })}
    </AppScreen>
  );
}

function Field({ label, theme, ...props }: { label: string; theme: ReturnType<typeof useTheme> } & TextInputProps) {
  return <View style={styles.field}><Text>{label}</Text><TextInput {...props} accessibilityLabel={label} placeholderTextColor={theme.textSecondary} style={[styles.input, { color: theme.text, borderColor: theme.border }]} /></View>;
}

function ChoiceGroup<T extends string>({ label, values, selected, labels, onSelect }: {
  label: string; values: readonly T[]; selected: T; labels: Record<T, string>; onSelect: (value: T) => void;
}) {
  const theme = useTheme();
  return <View style={styles.field}><Text>{label}</Text>{values.map((value) => <ActionButton key={value} title={`${selected === value ? '✓ ' : ''}${labels[value]}`} style={selected === value ? undefined : { backgroundColor: theme.secondaryAction }} onPress={() => onSelect(value)} />)}</View>;
}

const styles = StyleSheet.create({
  card: { padding: Spacing.three, borderWidth: 1, borderRadius: 14, gap: Spacing.two },
  field: { gap: Spacing.one },
  input: { minHeight: 48, borderWidth: 1, borderRadius: 10, paddingHorizontal: Spacing.three },
});
