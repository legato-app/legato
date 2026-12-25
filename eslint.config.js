import tseslint from 'typescript-eslint'

export default tseslint.config({ ignores: ['.claude', 'dist', 'target', 'src-tauri', 'node_modules', 'site/.next', 'site/.source', 'site/out', 'site/public/demo', 'site/next-env.d.ts', 'ui/src/shared/generated'] }, ...tseslint.configs.recommended)
