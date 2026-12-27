import { View } from 'react-native';
import { GroupForm } from '@/components/GroupForm';
import { Button, Card, Screen, T } from '@/components/ui';
import { useSession } from '@/lib/session';
import { spacing } from '@/lib/theme';

export default function Onboarding() {
  const { profile, session, signOut } = useSession();
  return (
    <Screen>
      <View style={{ marginTop: spacing.xl, marginBottom: spacing.xl }}>
        <T variant="h1">¡Hola{profile?.full_name ? `, ${profile.full_name.split(' ')[0]}` : ''}! 👋</T>
        <T variant="muted" style={{ marginTop: 6 }}>
          Crea un grupo para tu casa o familia, o únete con el código que te compartieron.
        </T>
      </View>
      <Card>
        <T style={{ fontWeight: '700' }}>¿Ya tenías un grupo?</T>
        <T variant="small" style={{ marginTop: 4 }}>
          Entraste con {session?.user.email}, y esta cuenta todavía no está en ninguno. Cierra sesión y entra con la cuenta que usaste antes, o pide el código a alguien del grupo: lo ve al tocar el nombre del grupo en Inicio.
        </T>
      </Card>
      <GroupForm />
      <Button title="Cerrar sesión" variant="ghost" onPress={signOut} style={{ marginTop: spacing.lg }} />
    </Screen>
  );
}
