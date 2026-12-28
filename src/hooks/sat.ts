import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ParsedInvoice, SatInvoice, SatYear } from '@/lib/satCore';
import { useGroup } from '@/lib/session';
import { supabase, unwrap } from '@/lib/supabase';

/** Datos del SAT de la persona que entró. La base de datos no los comparte con el grupo. */
export function useSat() {
  const { userId } = useGroup();
  return useQuery({
    queryKey: ['sat', userId],
    enabled: !!userId,
    queryFn: async () => {
      const invoices: SatInvoice[] = [];
      for (let from = 0; ; from += 1000) {
        const page = unwrap(
          await supabase
            .from('sat_invoices')
            .select('uuid, issuer_rfc, issuer_name, receiver_rfc, issued_on, total, effect, active, excluded, payment_form, taxable, exempt, withheld')
            .eq('user_id', userId)
            .order('issued_on', { ascending: false })
            .order('uuid')
            .range(from, from + 999),
        ) as SatInvoice[];
        invoices.push(...page.map((x) => ({ ...x, total: Number(x.total) })));
        if (page.length < 1000) break;
      }
      const [issuers, years] = await Promise.all([
        supabase.from('sat_issuers').select('rfc, medical').eq('user_id', userId),
        supabase.from('sat_years').select('year, income, exempt, withheld, mortgage_paid, mortgage_real, other_capped, uncapped').eq('user_id', userId),
      ]);
      return {
        invoices,
        medical: new Map((unwrap(issuers) as { rfc: string; medical: boolean }[]).map((x) => [x.rfc, x.medical])),
        years: unwrap(years) as SatYear[],
      };
    },
  });
}

function useSatMutation<V>(run: (userId: string, v: V) => Promise<void>) {
  const qc = useQueryClient();
  const { userId } = useGroup();
  return useMutation({
    mutationFn: (v: V) => run(userId, v),
    // También si falla a medias: lo que sí entró debe verse
    onSettled: () => qc.invalidateQueries({ queryKey: ['sat', userId] }),
  });
}

export const useImportInvoices = () =>
  useSatMutation(async (userId, list: ParsedInvoice[]) => {
    // Un lote debe traer las mismas columnas; lo que una fuente no trae se queda como estaba en la base
    const groups = new Map<string, object[]>();
    for (const x of list) {
      const row = { ...x, user_id: userId };
      const key = Object.keys(row).sort().join();
      groups.set(key, [...(groups.get(key) ?? []), row]);
    }
    for (const rows of groups.values())
      for (let i = 0; i < rows.length; i += 500)
        unwrap(await supabase.from('sat_invoices').upsert(rows.slice(i, i + 500), { onConflict: 'user_id,uuid' }));
  });

export const useSetMedical = () =>
  useSatMutation(async (userId, v: { rfc: string; medical: boolean }) => {
    unwrap(await supabase.from('sat_issuers').upsert({ ...v, user_id: userId }, { onConflict: 'user_id,rfc' }));
  });

export const useExcludeInvoice = () =>
  useSatMutation(async (userId, v: { uuid: string; excluded: boolean }) => {
    unwrap(await supabase.from('sat_invoices').update({ excluded: v.excluded }).eq('user_id', userId).eq('uuid', v.uuid));
  });

export const useSaveSatYear = () =>
  useSatMutation(async (userId, v: SatYear) => {
    unwrap(await supabase.from('sat_years').upsert({ ...v, user_id: userId, updated_at: new Date().toISOString() }, { onConflict: 'user_id,year' }));
  });

export const useDeleteSat = () =>
  useSatMutation(async (userId, _: void) => {
    for (const t of ['sat_invoices', 'sat_issuers', 'sat_years']) unwrap(await supabase.from(t).delete().eq('user_id', userId));
  });
