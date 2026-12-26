package com.naiwa.run;

import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // NAIWA_PLUGIN_REGISTER_BEGIN
        registerPlugin(NaiwaNativePlugin.class);
        // NAIWA_PLUGIN_REGISTER_END
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }
}
