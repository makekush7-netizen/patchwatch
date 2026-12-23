import security from "eslint-plugin-security";
import tseslint from "typescript-eslint";

export default [{
  files: ["**/*.{js,mjs,cjs,ts}"],
  languageOptions: { parser: tseslint.parser },
  plugins: { security },
  rules: security.configs.recommended.rules
}];
