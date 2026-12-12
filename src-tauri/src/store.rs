use std::{fs, io, io::Write, path::Path, thread, time::Duration};

pub fn load(path: &Path) -> io::Result<Option<String>> {
    match fs::read_to_string(path) {
        Ok(data) => Ok(Some(data)),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e),
    }
}

/// Never writes over the live file: a crash or a lock leaves the previous version whole.
pub fn save(path: &Path, data: &str) -> io::Result<()> {
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir)?;
    }
    let tmp = path.with_extension("json.tmp");
    let mut file = fs::File::create(&tmp)?;
    file.write_all(data.as_bytes())?;
    file.sync_all()?;
    drop(file);
    if path.exists() {
        fs::copy(path, path.with_extension("json.bak"))?;
    }
    // antivirus and sync tools on Windows hold files open for a moment
    let mut tries = 0;
    loop {
        match fs::rename(&tmp, path) {
            Err(_) if tries < 5 => {
                tries += 1;
                thread::sleep(Duration::from_millis(100));
            }
            result => return result,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn saves_atomically_and_keeps_the_previous_version() {
        let dir = std::env::temp_dir().join(format!("kinowriter-test-{}", std::process::id()));
        let path = dir.join("script.json");
        assert_eq!(load(&path).unwrap(), None);

        save(&path, "one").unwrap();
        assert_eq!(load(&path).unwrap().as_deref(), Some("one"));

        save(&path, "two").unwrap();
        assert_eq!(load(&path).unwrap().as_deref(), Some("two"));
        assert_eq!(fs::read_to_string(path.with_extension("json.bak")).unwrap(), "one");
        assert!(!path.with_extension("json.tmp").exists());

        fs::remove_dir_all(dir).unwrap();
    }
}
