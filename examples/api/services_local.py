"""Copy to a device project's __init__.py. Default: inspect local state only.

Run params: service_action="counter" increments an example-only persistent key;
reset_counter=true removes that key. No installation or network request is made.
"""

from xscript.android import pip, system


def main():
    params = system.params()
    action = params.get("service_action", "inspect")
    if action == "counter":
        key = "api_examples.services.runs"
        if params.get("reset_counter") is True:
            system.KeyValue.remove(key)
            print("Example counter removed")
            return
        runs = int(system.KeyValue.get(key, 0)) + 1
        system.KeyValue.save(key, runs)
        print("Example counter:", system.KeyValue.get(key))
        return
    if action != "inspect":
        raise ValueError("service_action must be inspect or counter")
    status = system.status()
    print("Channel:", status.get("channel", "unknown"))
    print("Project root:", system.R.root())
    print("Resource directory:", system.R.res())
    print("Foreground package:", system.current_app().get("packageName", ""))
    config = system.Config.get()
    print("Auto run:", config.get("auto_run"))
    print("Rerun after exit:", config.get("stop_re_run"))
    print("Project schedules:", len(system.Schedule.list()))
    print("Installed distributions including builtins:", len(pip.installed()))
    print("User-installed distributions:", len(pip.list()))


main()
