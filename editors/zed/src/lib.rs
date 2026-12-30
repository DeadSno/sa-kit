use zed_extension_api::{self as zed, Result};

struct SaKitExtension {
    cached_server: Option<String>,
}

impl zed::Extension for SaKitExtension {
    fn new() -> Self {
        Self {
            cached_server: None,
        }
    }

    fn language_server_command(
        &mut self,
        _language_server_id: &zed::LanguageServerId,
        worktree: &zed::Worktree,
    ) -> Result<zed::Command> {
        let server = match &self.cached_server {
            Some(path) => path.clone(),
            None => {
                let path = worktree
                    .which("sa-kit-lsp")
                    .or_else(|| worktree.which("dist/lsp/server.js"))
                    .ok_or_else(|| "SA-Kit LSP не найден: соберите npm run build или установите sa-kit-lsp".to_string())?;
                self.cached_server = Some(path.clone());
                path
            }
        };
        let (command, args) = if server.ends_with(".js") {
            ("node".to_string(), vec![server])
        } else {
            (server, vec![])
        };
        Ok(zed::Command {
            command,
            args,
            env: Default::default(),
        })
    }
}

zed::register_extension!(SaKitExtension);
