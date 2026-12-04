Because the whole idea behind this is to have the bot / agent interact with the browser, I believe we can extend this to not just be for testing. I believe this could be used for manual deployment steps, and for sandbox refresh steps.

Sandbox Refresh - often times when a sandbox is refreshed, there are a lot of manual steps that need to occur - some custom setting updates, named credentials updated, external client app creation, etc - many steps that do not happen automatically and users have to manually do - what if we could have the user do these once, the agent 'record' like we are doing with the test scripts, and then they can run the 'suite' of sandbox refresh steps whenever a sandbox is refreshed.

Also Manual Deployment Steps - a lot of deployments require manual steps to be done. Like custom setting updates, assign a permission set to someone, etc. Often times these steps happen in multiple environments, because we deploy to QA -> UAT -> Prod. Potentially the user can 'record' themselves doing it in QA, then the agent can do it in UAT and Prod when the user requests it.

Also, with both of these use cases, I'm thinking beyond the process of 'user records themselves, agent watches it, agent runs it back' - I would like to get to a situation where a user can give steps to AI, and AI can infer the steps needed by them. For instance, today I had to do a manual deployment task with these listed steps from the developer:

"Obtain the Record Type IDs for the IMDRF Annex E and Code - IMDRF Annex F record types on the Code\_\_c object, navigate to Setup > Object Manager > Code > Record Types, open each record type, and copy the ID from the URL. The value between /RecordTypes/ and /view is the Record Type ID.

After obtaining the IDs, navigate to Setup > Custom Settings > Record Type IDs, click Manage, open the existing record, and populate the Code - IMDRF Annex E and Code - IMDRF Annex F fields with the corresponding Record Type IDs.
Save the record to complete the configuration."

I feel like if I gave this descrption to an AI, they should be able to infer the steps, or ask clarifying questions until they do - or potentially they can start the playwright script / browser activity, and if they get stuck anywhere they can just ask me to clarify.

One more thing, I am starting to envision this as a Chrome Extension. I feel like it would be easier for more people to use it if that were the case. I'm envisioning a situation where you connect Salesforce (or are just logged into the environment you want to do the manual steps / sandbox refresh steps / regression test steps), you also connect a github repository that holds your scripts (test scripts, manual steps, refresh steps) - the agent can read the steps and write to git so it just creates new tasks as you ask it to - like you can create a manual task right in the chrome extension, and it would store it in your github, and can read it in the future as needed
