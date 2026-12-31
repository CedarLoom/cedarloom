# Screenshots

Screenshots are due where `gate.mjs` prints `Screenshots: required`: the branch changes a UI file. The pull request carries a before and an after screenshot of each changed view; a new view has an after image only, and its Before cell says New.

1. **Capture.** Drive the app with the project's run skill or visual test setup. Use invented data only, no secrets, real accounts or personal data, and capture the app's view alone: no desktop, other windows or local paths. Look at each image before the upload.
2. **Before.** On a clean tree, note the head commit, then `git switch --detach origin/<default branch>` for the before images. Switch back to the head commit before the pull request. Add no worktree and use no stash.
3. **Save** the images in the folder of the body file, never in the repository.
4. **Table.** In the Summary's Before | After table (the `changes` field of the `pr` kind), write one row per view: a Markdown image of the before file's relative path in the Before cell and of the after file in the After cell, alt text `<view> before` or `<view> after`.
5. **Attach.** Pass each file when opening the pull request through the repository provider's attachment support: it uploads the files and points each reference at its upload. On a public repository the images are public.
6. **Partial upload.** A non-zero exit that still prints the pull request's URL means the pull request exists. Attach the failed files by editing the pull request through the repository provider, or replace each failed file's cell, Before or After, with N/A and the reason and keep the cell whose upload worked.

Where your brief names a screenshots folder, the watcher opens the pull request: save the images there, name them as the brief says, and skip steps 3, 5 and 6.

The After cell is N/A with the reason and the evidence that the change works when the project has no way to run its app, or cannot run it on sample data. It is N/A too when the repository provider's CLI cannot attach files (an unsupported CLI version, a host without upload support, or without push access to the repository).
