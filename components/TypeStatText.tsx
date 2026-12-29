import React from 'react';
import { StyleProp, Text, TextStyle } from 'react-native';

// The Type value on a session card. iOS splits a word ("Hangboar" / "d") before it
// shrinks text that may wrap, so everything that shouldn't wrap gets its own
// one-line Text that shrinks to fit. Only two-word types ("Top Rope") may wrap.
export default function TypeStatText({ label, oneLine, style }: {
  label: string;      // may hold a line break, see stackTypeLabel
  oneLine?: boolean;  // training labels, e.g. "Lift + Hang"
  style: StyleProp<TextStyle>;
}) {
  const lines = label.split('\n');
  const mayWrap = !oneLine && lines.length === 1 && label.includes(' ');
  return (
    <>
      {lines.map((line, i) => (
        <Text
          key={i}
          style={[style, i < lines.length - 1 && { marginBottom: 0 }]}
          numberOfLines={mayWrap ? 2 : 1}
          adjustsFontSizeToFit
          minimumFontScale={0.6}
        >
          {line}
        </Text>
      ))}
    </>
  );
}
