import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTs from 'eslint-config-next/typescript';

const config = [
  ...nextVitals,
  ...nextTs,
  {
    rules: {
      // STACK change log: icons come from react-icons (Phosphor set per the design handoff), never lucide.
      'no-restricted-imports': [
        'error',
        {
          paths: [
            { name: 'lucide-react', message: 'Use react-icons/pi (Phosphor), per the design handoff.' },
            { name: 'sonner', message: 'Use react-hot-toast.' },
          ],
          patterns: [
            { group: ['react-icons/*', '!react-icons/pi'], message: 'Only the Phosphor set (react-icons/pi) is allowed.' },
          ],
        },
      ],
    },
  },
  {
    // 3D is allowed only in the landing hero (BLUEPRINT §10, STACK change log).
    files: ['app/(staff)/**', 'app/login/**', 'app/update/**', 'components/!(landing|three)/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [{ group: ['three', 'three/*', '@react-three/*'], message: '3D is only allowed on the S-13 landing hero.' }],
        },
      ],
    },
  },
  {
    ignores: ['coverage/**', 'tests/visual/**', '.next/**', '.cache/**', 'node_modules/**', 'next-env.d.ts', 'lib/api/schema.gen.ts', 'public/**', 'scripts/**'],
  },
];

export default config;
