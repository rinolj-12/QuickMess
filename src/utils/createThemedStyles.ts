/**
 * Creates a memoized light/dark style getter so each screen compiles its
 * StyleSheet at most once per theme instead of repeating cache boilerplate.
 */
export function createThemedStyles<T>(factory: (isDark: boolean) => T): (isDark: boolean) => T {
  let lightStyles: T | null = null;
  let darkStyles: T | null = null;

  return (isDark: boolean): T => {
    if (isDark) {
      if (!darkStyles) darkStyles = factory(true);
      return darkStyles;
    }
    if (!lightStyles) lightStyles = factory(false);
    return lightStyles;
  };
}
