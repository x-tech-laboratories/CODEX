// The desktop app's AppImage and Flatpak bundle, from X-App's preset.

import { electron_builder_config } from '@x-tech-laboratories/x-app/config/electron_builder'

export default electron_builder_config({
  id: 'codex',
  name: 'CODEX',
  app_id: 'com.xtechlaboratories.codex',
  comment: 'Contexts that gather items from other apps',
  categories: ['Office'],
  link_scheme: 'codex'
})
