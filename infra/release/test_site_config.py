import pathlib
import subprocess
import unittest

SCRIPT = pathlib.Path(__file__).resolve().parents[1] / "apply-site-config.sh"


class SiteConfigReadinessTests(unittest.TestCase):
    def test_digital_activity_has_explicit_tls_proxy(self):
        config = (SCRIPT.parent / "nginx" / "app.dacho.me.conf").read_text()
        location = config.split("location ^~ /api/digital-activity/ {", 1)[1].split("}", 1)[0]
        self.assertIn("proxy_pass http://127.0.0.1:8787/digital-activity/;", location)
        self.assertIn("proxy_set_header X-Forwarded-Proto $scheme;", location)
        self.assertIn("proxy_set_header X-Real-IP $remote_addr;", location)
        self.assertIn("location ^~ /api/digital-activity/ { return 403; }", config)

    def test_changelog_workspace_route_requires_sign_in(self):
        config = (SCRIPT.parent / "nginx" / "app.dacho.me.conf").read_text()
        location = config.split("location = /changelog {", 1)[1].split("}", 1)[0]
        self.assertIn("auth_request /_auth_check;", location)
        self.assertIn("try_files /index.html =404;", location)
        self.assertIn("error_page 401 = @changelog_sign_in;", location)
        self.assertIn("return 302 /sign-in?next=/changelog;", config)

    def check(self, scenario):
        return subprocess.run(
            ["bash", "-c", 'source "$1"\n' + scenario, "test", str(SCRIPT)],
            capture_output=True, text=True,
        )

    def test_waits_for_new_workers_and_actual_xml(self):
        result = self.check(r'''
        state=$(mktemp)
        trap 'rm -f "$state"' EXIT
        printf 0 > "$state"
        sleep() { :; }
        curl() {
          local count
          count=$(<"$state")
          printf '%s' "$((count+1))" > "$state"
          case $count in
            0) printf '<html>Previous SPA</html>';;
            1) printf 'HTTP/2 200\r\n';;
            2) printf '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"></urlset>';;
            3) printf 'HTTP/2 502\r\nX-Robots-Tag: noindex, nofollow\r\n';;
          esac
        }
        verify_reloaded_sites
        [[ $(<"$state") == 4 ]]
        ''')
        self.assertEqual(result.returncode, 0, result.stderr)

    def test_old_html_is_not_a_successful_sitemap(self):
        result = self.check(r'''
        sleep() { :; }
        curl() { printf '<html>Old worker</html>\nX-Robots-Tag: noindex, nofollow\n'; }
        verify_reloaded_sites
        ''')
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("sitemap XML", result.stderr)

    def test_missing_noindex_still_fails(self):
        result = self.check(r'''
        sleep() { :; }
        curl() { printf '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"></urlset>'; }
        verify_reloaded_sites
        ''')
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("noindex header", result.stderr)
