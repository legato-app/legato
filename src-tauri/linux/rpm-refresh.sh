#!/bin/sh
# The .lmix type and the legato:// handler; distros with file triggers do it too, harmlessly.
command -v update-mime-database >/dev/null 2>&1 && update-mime-database /usr/share/mime >/dev/null 2>&1
command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database -q /usr/share/applications
exit 0
