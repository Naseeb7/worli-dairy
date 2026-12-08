import { Link } from 'expo-router';
import { View } from 'react-native';

import { ActionButton } from '@/components/ui/action-button';
import { AppScreen } from '@/components/ui/app-screen';
import { StatePanel } from '@/components/ui/state-panel';
import { Text } from '@/components/ui/text';

export function ConsumerSignInPrompt({ title = 'Sign in required' }: { title?: string }) {
  return (
    <AppScreen>
      <View style={{ gap: 16, paddingTop: 24 }}>
        <Text variant="title">{title}</Text>
        <StatePanel title="Sign in to continue" message="Use your Consumer account to view this information." />
        <Link href="/consumer/sign-in" asChild>
          <ActionButton title="Sign in" />
        </Link>
      </View>
    </AppScreen>
  );
}
