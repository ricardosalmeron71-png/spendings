import { View } from 'react-native';
import { T } from './ui';

/** Render muy simple de markdown: **negritas** y viñetas */
export function RichText({ text, color }: { text: string; color: string }) {
  return (
    <View style={{ gap: 4 }}>
      {text.split('\n').map((line, i) => {
        const bullet = /^\s*[-*•]\s+/.test(line);
        const heading = /^#{1,3}\s/.test(line);
        const clean = line.replace(/^\s*[-*•]\s+/, '').replace(/^#{1,3}\s/, '');
        const parts = clean.split(/(\*\*[^*]+\*\*)/g);
        if (!clean.trim()) return <View key={i} style={{ height: 4 }} />;
        return (
          <View key={i} style={{ flexDirection: 'row', gap: 6 }}>
            {bullet && <T color={color}>•</T>}
            <T color={color} style={{ flex: 1, lineHeight: 21, fontWeight: heading ? '700' : '400' }}>
              {parts.map((p, j) =>
                p.startsWith('**') ? (
                  <T key={j} color={color} style={{ fontWeight: '700' }}>{p.slice(2, -2)}</T>
                ) : (
                  p
                ),
              )}
            </T>
          </View>
        );
      })}
    </View>
  );
}
