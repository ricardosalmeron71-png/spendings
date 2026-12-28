import { router } from 'expo-router';
import { View } from 'react-native';
import { Button, Card, IconCircle, T } from '@/components/ui';
import { useUncategorizedCount } from '@/hooks/queries';
import { spacing, useColors } from '@/lib/theme';

/** Invita a clasificar los movimientos sin categoría. No aparece si no hay. */
export function UncategorizedCard() {
  const c = useColors();
  const count = useUncategorizedCount().data ?? 0;
  if (!count) return null;
  return (
    <Card>
      <View style={{ flexDirection: 'row', gap: spacing.md, alignItems: 'center' }}>
        <IconCircle icon="pricetags" color={c.warning} size={42} />
        <View style={{ flex: 1 }}>
          <T style={{ fontWeight: '700' }}>{count === 1 ? '1 movimiento sin categoría' : `${count} movimientos sin categoría`}</T>
          <T variant="small">Clasifícalos por comercio, con ayuda de la IA.</T>
        </View>
      </View>
      <Button title="Categorizar" icon="sparkles" small style={{ marginTop: spacing.md }} onPress={() => router.push('/categorize')} />
    </Card>
  );
}
