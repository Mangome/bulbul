//! 仅供手动检查签名清单失败时显示正式版号。不会从重定向地址下载安装包。
use std::time::Duration;

const RELEASES: &str = "https://github.com/Mangome/bulbul/releases/";

fn stable_version(location: &str) -> Option<String> {
    let tag = location.strip_prefix(RELEASES)?.strip_prefix("tag/v")?;
    let version = semver::Version::parse(tag).ok()?;
    (version.pre.is_empty() && version.build.is_empty()).then(|| version.to_string())
}

fn release_client() -> Result<reqwest::Client, reqwest::Error> {
    // 与更新插件共用 ring。即使插件在创建客户端之前失败，也能独立执行版本查询。
    let _ = rustls::crypto::ring::default_provider().install_default();
    reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(6))
        .user_agent("Bulbul")
        .build()
}

#[tauri::command]
pub async fn get_published_version() -> Result<String, String> {
    let response = release_client()
        .map_err(|err| err.to_string())?
        .head(format!("{RELEASES}latest"))
        .send()
        .await
        .map_err(|err| err.to_string())?;

    if response.status().is_redirection() {
        if let Some(version) = response
            .headers()
            .get(reqwest::header::LOCATION)
            .and_then(|value| value.to_str().ok())
            .and_then(stable_version)
        {
            return Ok(version);
        }
    }
    Err("未获取到正式版号".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn client_works_before_updater_runs() {
        release_client().expect("应能独立创建发布页客户端");
    }

    #[test]
    fn only_accepts_official_stable_tags() {
        assert_eq!(
            stable_version(&format!("{RELEASES}tag/v0.7.15")).as_deref(),
            Some("0.7.15")
        );
        for suffix in [
            "",
            "latest",
            "tag/v0.8.0-beta",
            "tag/v0.8.0/other",
            "tag/v0.8.0+dev",
        ] {
            assert_eq!(stable_version(&format!("{RELEASES}{suffix}")), None);
        }
        assert_eq!(stable_version("https://example.com/tag/v0.8.0"), None);
    }
}
